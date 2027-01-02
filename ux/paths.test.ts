import './part.ts'
import { DOUBTS } from './doubts.ts'
import { readFile } from 'node:fs/promises'
import type { Browser, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { openXlsx } from '../shared/import/xlsx.ts'
import { emptyConfig } from '../shared/types.ts'
import { fingerDrag, Person, typeText } from './person.ts'
import { EDITING } from './editing.ts'
import { HARDER, HARDER_FACTS } from './harder.ts'
import { MESSY } from './messy.ts'
import { ROLES } from './roles.ts'
import { TASKS } from './tasks.ts'
import { launch, newWorld, view, settings } from './world.ts'
import { line, xlsx } from './xlsx.ts'

/** 每個任務的最短路徑：做得到，而且步數不超過上限。 */
/** 表格下面的建議：最有用的直接看得到，其他的收在「還有幾個建議」裡。 */
const idea = async (page: Page, name: string) => {
  const found = page.locator('.gains').getByRole('button', { name })
  await page.locator('.gains').waitFor()
  if (!await found.isVisible()) await page.getByRole('button', { name: '其他建議' }).click()
  return found
}
const more = async (p: Person, name: string) => { await p.page.locator('.gains').waitFor(); if (!await p.page.locator('.gains').getByRole('button', { name }).isVisible()) await p.click('其他建議'); await p.click(name) }

const PATHS: Record<string, (p: Person) => Promise<void>> = {
  async 客戶改了要知道(p) {
    await p.click(p.page.locator('.sidebar').getByText('客戶', { exact: true }))
    await p.click(p.page.getByRole('button', { name: '改了通知我', exact: true }))
    await p.click('別人改了就通知我')
    await p.click(p.page.getByLabel('也寄信給我，一小時最多一封'))
    await p.page.waitForFunction(() => !document.querySelector<HTMLInputElement>('dialog .ways input')?.disabled)
  },
  async 登記新買的儀器(p) {
    await p.click('＋ 新增表格'); await p.click('從空白開始'); await p.fill('表格名稱', '儀器清單')
    await p.click('去用「設備清冊」'); await p.click('＋ 新增一筆')
    await p.type('示波器 B'); await p.press('Tab'); await p.type('EQ-105'); await p.press('Tab'); await p.type('陳先生'); await p.press('Enter')
  },
  async 公司搬家與升職(p) {
    await p.click(p.page.getByRole('region', { name: '範本' }).getByRole('button', { name: '一起改這 3 張表' })); await p.click(p.page.getByRole('button', { name: /^山海精機/ }))
    const fix = async (cell: string, text: string) => { await p.click(cell); await p.fill(p.page.locator('.edit-open input'), text); await p.press('Enter'); await p.page.locator('.toast', { hasText: text }).waitFor() }
    await fix('改「山海精機」的「地址」', '虛構市新路 9 號'); await fix('改「王小明」的「職稱」', '業務協理')
    await p.click('改「寄樣品」的「已經聯絡」'); await p.page.locator('.toast', { hasText: '已經聯絡' }).waitFor()
  },
  async 誰在管調薪(p) {
    await p.click('找所有表格'); await p.fill('在所有表格裡找', '調薪')
    await p.page.getByText('已經有「薪資調整」').waitFor()
    p.answer = '「薪資調整」，找 me@example.com'
  },
  async 整理左邊的清單(p) {
    const more = (name: string) => p.page.locator('.sidebar').getByRole('button', { name: `「${name}」的選項` })
    await p.click(more('專案')); await p.click('＋ 新的一組'); await p.type('案子'); await p.press('Enter')
    const group = p.page.getByRole('region', { name: '案子' })
    await group.getByText('專案', { exact: true }).waitFor()
    await p.click(more('工作')); await p.click(p.page.locator('.side-list .menu').getByText('案子', { exact: true }))
    await group.getByText('工作', { exact: true }).waitFor()
    await p.click(more('客戶')); await p.click('釘選到最上面')
    await p.page.getByRole('list', { name: '你釘選的表格' }).getByText('客戶', { exact: true }).waitFor()
  },
  async 從文字分出類型(p) {
    await p.click(p.page.locator('.sidebar').getByText('報修紀錄', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '問題描述' }).getByRole('button')); await p.click('把內容整理成欄位')
    await p.click('問題類型'); await p.click('急迫程度')
    await p.click('加上這 2 欄')
    await p.click(p.page.getByRole('status').getByRole('button', { name: '複製給 AI 的話' }).first())
    const asked = await p.page.evaluate(() => navigator.clipboard.readText())
    await TASKS.find((t) => t.id === '從文字分出類型')!.assistant!(asked, (method, path, payload, key) => p.page.evaluate(async (a) => {
      const res = await fetch(`/api/v1${a.path}`, { method: a.method, headers: { authorization: `Bearer ${a.key}`, ...(a.payload && { 'content-type': 'application/json' }) }, body: a.payload && JSON.stringify(a.payload) })
      return res.json()
    }, { method, path, payload, key }))
    // 從 AI 那邊切回來，就看得到送回來的。
    await p.page.evaluate(() => dispatchEvent(new Event('focus')))
    await p.click('看結果')
    await p.click(p.page.getByRole('checkbox', { name: /異音/ }))
    await p.click('填上這 6 筆')
    await p.page.getByText(/填好 6 筆/).waitFor()
  },
  async 放車子照片(p) {
    await p.click(p.page.locator('.sidebar').getByText('車子規格', { exact: true }))
    await p.click('＋ 新增欄位'); await p.type('照片')
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('columnheader', { name: '照片' }).waitFor()
    await p.click(p.cell(1, 3)); await p.click(p.cell(1, 3).locator('.arrow'))
    await p.upload('休旅車.png', TASKS.find((t) => t.id === '放車子照片')!.files!['休旅車.png']!)
    await p.cell(1, 3).locator('img').waitFor()
  },
  async 建清單(p) {
    await p.click('＋ 新增表格'); await p.click('從空白開始')
    await p.type('設備借用'); await p.press('Enter')
    for (const name of ['品名', '借用人', '借出日期', '已歸還']) { await p.type(name); await p.press('Enter') }
    await p.click('建立表格')
    await p.page.getByRole('heading', { name: '設備借用' }).waitFor()
    await p.page.locator('.grid:focus').waitFor()
    for (const text of ['筆電', '王小明', '2026/12/1']) { await p.type(text); await p.press('Tab') }
    await p.click(p.cell(1, 0))
    for (const text of ['投影機', '李小華', '2026/12/15']) { await p.type(text); await p.press('Tab') }
    await p.press('Space')
  },
  async 匯入檔案(p) {
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV')
    await p.upload('通訊錄.csv', TASKS.find((t) => t.id === '匯入檔案')!.files!['通訊錄.csv']!)
    await p.click('檢查')
    await p.click('匯入 5 筆')
    await p.page.getByRole('heading', { name: '通訊錄' }).waitFor()
  },
  async '匯入 Excel'(p) {
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV')
    await p.upload('設備管理.xlsx', TASKS.find((t) => t.id === '匯入 Excel')!.files!['設備管理.xlsx']!)
    await p.choose('這個檔案有 3 張工作表', '借用紀錄')
    await p.click('檢查')
    await p.click('匯入 4 筆')
    await p.page.getByRole('heading', { name: '借用紀錄' }).waitFor()
  },
  async '一次搬好幾份 Excel'(p) {
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV')
    await p.uploadAll(TASKS.find((t) => t.id === '一次搬好幾份 Excel')!.files!)
    await p.click('用「廠商通訊錄」')
    await p.page.getByLabel('採購明細到料號彙總：加總').waitFor()
    if (process.env.UX_SHOT) await p.page.screenshot({ path: process.env.UX_SHOT })
    await p.click('搬 3 張表、2 個畫面')
    await p.click('打開「採購明細」')
    await p.page.getByRole('heading', { name: '採購明細' }).waitFor()
    // 離開之後，再打開匯入還能整批改回；這裡只看得到，不按。
    await p.page.getByText('料號彙總').first().waitFor()
  },
  async '匯入雜亂的 Excel'(p) {
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV')
    await p.upload('零用金.xlsx', TASKS.find((t) => t.id === '匯入雜亂的 Excel')!.files!['零用金.xlsx']!)
    // 沒有放進表裡的內容都看得到。
    for (const text of ['114 年第一季零用金', '合計、27000', '製表：黃詩涵']) await p.page.getByRole('region', { name: '讀取時的整理' }).getByText(text).waitFor()
    if (process.env.UX_SHOT) await p.page.screenshot({ path: process.env.UX_SHOT })
    await p.click('檢查')
    await p.click('匯入 6 筆')
    await p.page.getByRole('heading', { name: '零用金' }).waitFor()
  },
  async 給整個部門看(p) {
    await p.click(p.page.getByRole('button', { name: '邀請同事、設定權限' }))
    await p.click('整個部門或群組')
    await p.page.locator('option', { hasText: '業務部（2 人）' }).waitFor({ state: 'attached' })
    await p.page.getByLabel('哪一個群組').selectOption({ label: '業務部（2 人）' }); p.steps++
    await p.click('分享給整個群組')
    await p.page.getByText('群組「業務部」').waitFor()
  },
  async 同意同事的申請(p) {
    await p.click(p.page.getByRole('button', { name: '邀請同事、設定權限' }))
    await p.click(p.page.locator('.request').getByText('可以用到什麼時候'))
    await p.page.locator('.request').getByLabel('可以用到哪一天').fill('2030-06-30'); p.steps++
    await p.click('同意')
    await p.page.getByText('audit@example.com 現在可以看了').waitFor()
  },
  async 改規格要先問過(p) {
    await p.click(p.page.locator('.sidebar').getByText('料號規格', { exact: true }))
    // 從那一欄打開，已經選好「重要」和這一欄。
    await p.click(p.page.getByRole('columnheader', { name: '韌體版本' }).getByRole('button').first()); await p.click(p.page.getByRole('button', { name: '修改要先經過同意' }))
    await p.click(p.page.getByLabel('新增一筆也要')); await p.click('儲存')
    // 存好後，欄位名稱旁邊看得出哪一欄受保護。
    await p.page.locator('.grid thead').getByRole('img', { name: '修改要先經過同意' }).waitFor()
    expect(await p.page.locator('.grid thead').getByRole('img', { name: '修改要先經過同意' }).count()).toBe(1)
  },
  async 看過再點頭(p) {
    await p.click(p.page.locator('.find-button', { hasText: '要處理的' }))
    const item = (name: string) => p.page.locator('.asked').filter({ hasText: name })
    for (const [name, why] of [['PN-10023', '容量是 128GB 沒有錯'], ['PN-10024', 'B-1.9 還沒測完']] as const) {
      await p.click(item(name).getByRole('button', { name: '退回', exact: true })); await p.type(why); await p.click('退回給 mei')
      await item(name).waitFor({ state: 'detached' })
    }
    await p.click(p.page.getByLabel('全選')); await p.click('同意選取的 3 件')
  },
  async 改了怎麼沒變(p) {
    await p.click(p.page.locator('.sidebar').getByText('料號規格', { exact: true }))
    await p.click(p.cell(2, 3)); await p.type('B-1.9'); await p.press('Enter')
    await p.page.getByText('等同意：B-1.9').waitFor()
    p.answer = '還是 B-1.8，要等 me 同意'
  },
  async 固定清單(p) {
    await p.click(p.page.locator('.sidebar').getByText('工作', { exact: true }))
    await p.click('篩選'); await p.click(p.page.locator('.field-choices').getByText('完成'))
    await p.choose('條件', 'isFalse')
    await p.click('排序'); await p.click(p.page.locator('.field-choices').getByText('工時'))
    await p.choose('方向', 'true')
    await p.click('把這個畫面存起來'); await p.fill('名稱', '未完成'); await p.click('儲存')
    await p.page.locator('.views').getByText('未完成').waitFor()
  },
  async 合起來看(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('跨表畫面'))
    await p.click(p.page.locator('.across-place').filter({ hasText: '客戶' })); await p.click(p.page.locator('.across-inside').getByText('產業'))
    await p.click(p.page.locator('.across-place').filter({ hasText: '工作' })); await p.click(p.page.getByText('只看統計')); await p.click(p.page.locator('.across-stat').getByText('工時'))
    await p.click('建立跨表畫面')
    const { page } = p
    await page.getByText('「專案總表」已經存好').waitFor()
    // 最上面那個專案有三件工作，還是只有一列；最下面是全部的合計。
    await page.locator('.across tbody tr').filter({ hasText: '產線看板' }).filter({ hasText: '62' }).waitFor()
    expect(await page.locator('.across tbody tr').count()).toBe(6)
    await page.locator('.across tfoot').getByText('121').waitFor()
  },
  async 從名單挑選(p) {
    await p.click('＋ 新增欄位'); await p.type('負責人'); await p.choose('類型', 'select')
    await p.fill('選項 1', '小安'); await p.press('Enter'); await p.type('小柏')
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('columnheader', { name: '負責人' }).waitFor()
    await p.click(p.cell(0, 4)); await p.click(p.cell(0, 4).locator('.arrow')); await p.click(p.page.locator('.choices').getByText('小安'))
  },
  async 反悔修改(p) {
    await p.click(p.cell(1, 2)); await p.press('Delete')
    await p.page.getByText('已清除').waitFor()
    await p.press('Control+z')
  },
  async 救回刪除(p) {
    await p.click(p.page.getByLabel('打開「安和診所」'))
    await p.click('刪除這筆')
    await p.click('只刪這一筆')
    await p.click(p.page.locator('.toast').getByText('復原'))
    await p.page.getByText('共 4 筆').waitFor()
  },
  async 一次刪多筆(p) {
    await p.click(p.page.locator('.sidebar').getByText('工作', { exact: true }))
    for (const name of ['訪談產線主管', '錄製示範課程', '撰寫保養手冊']) await p.click(p.page.getByLabel(`選取「${name}」`))
    await p.click('刪除 3 筆')
  },
  async 貼上表格(p) {
    await p.click(p.cell(4, 0)); await p.press('Control+v')
  },
  async 更新名單(p) {
    await p.click('＋ 新增表格'); await p.click('貼上資料'); await p.press('Control+v')
    await p.page.getByText('建議放進「客戶」').waitFor()
    await p.page.getByText('還有 1 筆要你決定。').waitFor();
    // 沒有對應的欄位也留得下來。
    await p.click(p.page.getByRole('button', { name: /^新增「備註」欄位/ })); await p.page.getByRole('cell', { name: '一月起' }).waitFor()
    await p.click('同一筆，更新它')
    await p.click('新增 1 筆、修改 2 筆')
    await p.page.getByText('新增了 1 筆，修改了 2 筆').waitFor()
    // 整批復原，再重做回來。
    await p.page.locator('.toast').getByText('復原').click(); await p.page.getByRole('gridcell', { name: '示範聯絡人 B' }).waitFor()
    await p.page.locator('.grid').focus(); await p.page.keyboard.press('Control+y'); await p.page.getByRole('gridcell', { name: '鄭小姐' }).waitFor()
  },
  async 只改一個地方(p) {
    await p.click(p.page.locator('.sidebar').getByText('借用紀錄', { exact: true }))
    await p.click(p.page.getByLabel('表格選項')); await p.click(p.page.getByRole('button', { name: /^拆成另一張表/ }))
    await p.page.getByText('有 1 處內容不一樣，挑一個留下來').waitFor()
    expect(await p.page.getByRole('radio', { name: /^三樓倉庫/ }).isChecked()).toBe(true)
    await p.click(p.page.getByRole('button', { name: '拆開', exact: true }))
    await p.page.getByText('整理好了，多了「設備」').waitFor()
    await p.click(p.page.locator('.sidebar').getByText('設備', { exact: true }))
    await p.click(p.page.getByRole('grid', { name: '設備' }).getByRole('gridcell', { name: '三樓倉庫' })); await p.type('五樓機房'); await p.press('Enter')
    // 每一筆借用紀錄都跟著變。
    await p.page.locator('.sidebar').getByText('借用紀錄', { exact: true }).click()
    await expect.poll(() => p.page.getByRole('gridcell', { name: '五樓機房' }).count()).toBe(3)
    // 接著在關係圖上再連起兩張表。
    await p.page.getByRole('button', { name: '資料庫選項' }).click(); await p.page.getByRole('button', { name: /^表格之間的關係/ }).click()
    await p.page.getByRole('region', { name: '表格之間的關係' }).getByRole('listitem').filter({ hasText: /^設備.*借用紀錄/ }).first().waitFor({ state: 'attached' })
    await p.page.getByRole('button', { name: '＋ 連起兩張表' }).click()
    await p.page.getByLabel(/哪一張表的每一筆/).selectOption('設備'); await p.page.getByLabel(/從哪一張表/).selectOption('客戶')
    await p.page.getByRole('button', { name: '連起來' }).click()
    await p.page.getByRole('region', { name: '表格之間的關係' }).getByRole('listitem').filter({ hasText: /^客戶.*設備/ }).first().waitFor({ state: 'attached' })
  },
  async 挑對的留下來(p) {
    await p.click(p.page.locator('.sidebar').getByText('叫修紀錄', { exact: true }))
    await p.click(p.page.locator('.advice .primary'))
    await p.page.getByText('處內容不一樣，挑一個留下來').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-split.png` })
    await p.click(p.page.getByRole('radio', { name: /^02-2111-9999/ }))
    await p.click(p.page.locator('fieldset', { hasText: '0912-000-444' }).getByRole('radio', { name: /^都留著/ }))
    await p.click(p.page.getByRole('radio', { name: /^黃小姐/ }))
    await p.click(p.page.locator('fieldset', { hasText: '02-2777-8880' }).getByRole('radio', { name: '都不對，自己打' }))
    expect(await p.page.getByRole('button', { name: '就這樣整理' }).isDisabled()).toBe(true)
    await p.type('02-2777-8881')
    // 下面的樣子跟著挑的變。
    for (const text of ['02-2111-9999', '02-2333-4444、0912-000-444', '黃小姐', '02-2777-8881']) await p.page.locator('.split-result mark', { hasText: text }).waitFor()
    if (process.env.SHOT) { await p.page.locator('.split-result mark').last().scrollIntoViewIfNeeded(); await p.page.screenshot({ path: `${process.env.SHOT}-after.png` }); await p.page.setViewportSize({ width: 390, height: 760 }); await p.page.screenshot({ path: `${process.env.SHOT}-phone.png` }); await p.page.setViewportSize({ width: 1200, height: 760 }) }
    await p.click('就這樣整理')
    await p.page.getByText('整理好了，多了「廠商」').waitFor()
  },
  async 拆開後反悔(p) {
    await p.click(p.page.locator('.sidebar').getByText('叫修紀錄', { exact: true }))
    await p.click(p.page.locator('.advice .primary')); await p.click('就這樣整理')
    await p.page.getByText('整理好了，多了「廠商」').waitFor()
    // 先看過新的表，回來還是可以整次復原。
    await p.click(p.page.locator('.sidebar').getByText('廠商', { exact: true })); await p.page.getByRole('columnheader', { name: '叫修日期' }).waitFor({ state: 'detached' })
    await p.click(p.page.locator('.sidebar').getByText('叫修紀錄', { exact: true }))
    await p.click(p.page.getByRole('button', { name: '↶ 復原' }))
    await p.page.getByText('已復原：變回一張表').waitFor()
    await p.page.getByRole('gridcell', { name: '02-2111-9999' }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-unsplit.png` })
  },
  async 含稅再算一次(p) {
    await p.click(p.page.locator('.sidebar').getByText('採購', { exact: true }))
    await p.click('＋ 新增欄位'); await p.type('含稅')
    await p.page.getByLabel('類型').selectOption('自動計算（加減乘除、天數、總分、等級、分攤、餘額）')
    await p.page.getByLabel('從哪個欄位開始算').selectOption('小計')
    await p.page.getByLabel('第 1 步怎麼算').selectOption('*')
    await p.page.getByLabel('第 1 步用什麼算').selectOption('')
    await p.page.getByLabel('固定的數字').fill('1.05')
    await p.page.getByText('＝ 小計 × 1.05').waitFor()
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('gridcell', { name: '5,040' }).waitFor()
    // 改裡面的算式，外面的跟著重算，欄位都留在原位。
    await p.click(p.page.getByRole('columnheader', { name: '小計' }).getByRole('button', { name: '小計' }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-formula.png` })
    await p.click('修改怎麼算、名稱')
    await p.click('＋ 再算一步')
    await p.page.getByLabel('第 2 步用什麼算').selectOption('運費')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-formula2.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('gridcell', { name: '5,145' }).waitFor()
    const heads = await p.page.getByRole('columnheader').allInnerTexts()
    expect(['運費', '小計', '備註', '含稅'].map((n) => heads.findIndex((h) => h.includes(n))).every((x, i, all) => !i || x > all[i - 1]!)).toBe(true)
  },
  async 手機找畫面(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.click(p.page.getByRole('button', { name: /^換個畫面/ }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-tabs.png` })
    await p.click(p.page.locator('.more-tabs .popover').getByText('快到期的'))
    await p.page.getByText('共 3 筆').waitFor(); p.answer = '3 筆'

  },
  async 廠商換電話(p) {
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV'); await p.upload('叫修紀錄.csv', TASKS.find((t) => t.id === '廠商換電話')!.files!['叫修紀錄.csv']!)
    await p.click(p.page.locator('dialog .primary')); await p.click(p.page.locator('dialog .primary'))
    // 匯入後直接用他的資料問。
    await p.page.getByText('重複打了 4 次').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-ask.png` })
    await p.click(p.page.locator('.advice .primary'))
    await p.page.getByRole('heading', { name: '「廠商」的內容只記一次' }).waitFor()
    await p.page.getByText('以後：記在「廠商」一次').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-split.png` })
    await p.click('就這樣整理')
    await p.page.getByText('整理好了，多了「廠商」').waitFor()
    await expect.poll(() => p.page.locator('.advice').count()).toBe(0)
    await p.click(p.page.locator('.sidebar').getByText('廠商', { exact: true }))
    await p.click(p.page.getByRole('grid', { name: '廠商', exact: true }).getByRole('gridcell', { name: '02-2111-2222' })); await p.type('02-9999-0000'); await p.press('Enter')
  },
  async 開始記拜訪(p) {
    await p.click('＋ 新增表格'); await p.click('從空白開始')
    await p.type('拜訪紀錄'); await p.press('Enter'); await p.type('客戶'); await p.press('Enter'); await p.type('拜訪日期'); await p.press('Enter'); await p.type('談話內容')
    // 名稱和現有的表相同，已經預選從那裡挑。
    expect(await p.page.getByLabel(/^從「客戶」挑選/).isChecked()).toBe(true)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-new.png` })
    await p.click('建立表格')
    await p.page.getByRole('heading', { name: '拜訪紀錄' }).waitFor()
    await p.click(p.page.locator('[data-cell="0-0"]')); await p.type('新月書店')
    await p.page.getByText('＋ 把「新月書店」加到「客戶」').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-add.png` })
    await p.press('Enter')
    await p.page.locator('td .linked').getByText('新月書店').waitFor()
    await p.press('ArrowRight'); await p.type('今天'); await p.press('Tab'); await p.type('書架報價'); await p.press('Enter')
  },
  async 誰參加過(p) {
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV'); await p.upload('會議紀錄.csv', TASKS.find((t) => t.id === '誰參加過')!.files!['會議紀錄.csv']!)
    await p.click(p.page.locator('dialog .primary')); await p.click(p.page.locator('dialog .primary'))
    await p.page.getByText('有些一格寫了好幾個').waitFor()
    await p.click(p.page.locator('.advice .primary'))
    expect(await p.page.getByLabel('可能好幾個').isChecked()).toBe(true)
    await p.page.getByText('8 處全部對到，沒有遺漏').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-several.png` })
    await p.click('改成用挑的')
    await expect.poll(() => p.page.locator('td .linked').getByText('陳大文').count()).toBe(3)
  },
  async 不用再打客戶名稱(p) {
    await p.click(p.page.locator('.sidebar').getByText('報價單', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '客戶' }).getByRole('button', { name: '客戶' })); await p.click('改成從另一張表挑選')
    // 名稱一樣的表已經選好，也說出對不到的是哪一個。
    await p.page.getByText('4 筆已經對到').waitFor()
    await p.page.getByText('「新月書店」').waitFor()
    // 寫法不同時，可以直接指出是哪一筆。
    const which = p.page.getByLabel(/^「新月書店」/)
    await which.click(); await p.page.getByText('安和診所', { exact: true }).last().click(); await p.page.getByText('5 筆全部對到').waitFor()
    await which.click(); await p.page.locator('dialog .choices').getByText('清除').click()
    await p.click(p.page.locator('dialog').getByText('聯絡人', { exact: true }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-connect.png` })
    await p.click('改成用挑的')
    await p.page.getByText('以後這一欄從「客戶」挑選。新加了 1 筆到「客戶」，其他內容還沒填').waitFor()
    await expect.poll(() => p.page.getByRole('gridcell', { name: '示範聯絡人 A' }).count()).toBe(3)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-connected.png` })
  },
  async 改回自己打字(p) {
    await p.click(p.page.locator('.sidebar').getByText('報價單', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '客戶' }).getByRole('button', { name: '客戶' })); await p.click('改回自己打字')
    await p.page.getByText('每一格換成對方的名稱').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-release.png` })
    await p.click(p.page.locator('dialog').getByRole('button', { name: '改回自己打字' }))
    await p.page.getByText('「客戶」改回自己打字了').waitFor()
    await p.click(p.page.getByRole('row', { name: /Q-03/ }).getByText('山海精機')); await p.type('路過的散客'); await p.press('Enter')
    await p.page.getByText('路過的散客').waitFor()
  },
  async 改了又反悔(p) {
    await p.click(p.page.locator('.sidebar').getByText('報價單', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '客戶' }).getByRole('button', { name: '客戶' })); await p.click('改回自己打字')
    await p.click(p.page.locator('dialog').getByRole('button', { name: '改回自己打字' }))
    await p.click(p.page.getByRole('status').getByRole('button', { name: '復原' }))
    await p.page.getByText('已復原').waitFor()
  },
  async 廠商改用挑的(p) {
    await p.click(p.page.locator('.sidebar').getByText('請購單', { exact: true }))
    await p.click(p.page.locator('.advice .primary'))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-vendor.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByText('以後這一欄從「廠商名單」挑選').waitFor()
  },
  async 說明表格的關係(p) {
    await p.click(p.page.getByRole('button', { name: '資料庫選項' })); await p.click(p.page.getByRole('button', { name: /^表格之間的關係/ }))
    await p.click(p.page.locator('[data-table="設備"]'))
    await p.page.getByRole('heading', { name: '「設備」怎麼連' }).waitFor()
    p.answer = (await p.page.locator('.picked .bonds').innerText()).replace(/\s+/g, ' ')
  },
  async 這個月的報價(p) {
    // 從左邊匯入也會問要不要放進欄位相同的表。
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV')
    await p.upload('十二月報價.csv', TASKS.find((t) => t.id === '這個月的報價')!.files!['十二月報價.csv']!)
    await p.click('放進「報價單」')
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByText('「客戶」名單裡還沒有這 2 個：「晨光牙醫」、「遠山旅行社」').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-names.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByText('已匯入 5 筆，也在「客戶」加了 2 筆').waitFor()
    await expect.poll(() => p.page.locator('td .linked').getByText('晨光牙醫').count()).toBe(2)
  },
  async 從頭管設備(p) {
    const { files } = TASKS.find((t) => t.id === '從頭管設備')!
    for (const name of ['設備.csv', '外借紀錄.csv']) {
      await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV'); await p.upload(name, files![name]!)
      await p.click(p.page.locator('dialog .primary')); await p.click(p.page.locator('dialog .primary'))
      await p.page.getByRole('heading', { name: name.replace('.csv', ''), exact: true }).waitFor()
    }
    await p.click(p.page.locator('.advice .primary')); await p.click('改成用挑的')
    await p.click('在「設備」顯示各有幾筆')
    if (process.env.SHOT) { await p.page.getByText('多了「外借紀錄筆數」').waitFor(); await p.page.screenshot({ path: `${process.env.SHOT}-count.png` }) }
    await p.click('＋ 新增一筆'); await p.type('何雅文')
    await p.click(p.page.locator('.panel').getByRole('combobox')); await p.click(p.page.locator('.panel .choices').getByText('投影機 A'))
    await p.click(p.page.locator('.panel').getByRole('button', { name: '今天' }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-today.png` })
    // 存得慢時就換到別張表，筆數也要算進剛加的那一筆。
    await p.page.route(/\/rows$/, async (r) => { await new Promise((done) => setTimeout(done, 1000)); await r.continue() })
    await p.click(p.page.locator('.panel').getByRole('button', { name: '新增', exact: true }))
    await p.click(p.page.locator('.sidebar').getByText('設備', { exact: true }))
    await p.page.getByRole('row', { name: /投影機 A/ }).getByText('4', { exact: true }).waitFor()
    // 自己加欄位時，名稱像是在算次數就先選好統計。
    await p.page.getByRole('button', { name: '＋ 新增欄位' }).click(); await p.page.keyboard.type('借過幾次')
    await p.page.locator('dialog').getByText('新增或修改時會自動更新').waitFor()
    p.answer = '4'
  },
  async 記錄維修(p) {
    await p.click('＋ 新增表格'); await p.click('從空白開始'); await p.type('維修紀錄'); await p.press('Enter')
    await p.type('維修項目'); await p.press('Enter'); await p.type('維修日期'); await p.press('Enter'); await p.type('承辦廠商')
    await p.click(p.page.getByLabel('從「廠商名單」挑選'))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-repair.png` })
    await p.click(p.page.locator('dialog').getByRole('button', { name: '建立表格' }))
    await p.click(p.cell(0, 0)); await p.type('空調漏水'); await p.press('Tab'); await p.type('2026/12/21'); await p.press('Tab')
    await p.type('順發'); await p.click(p.page.locator('.choices').getByText('順發水電'))
  },
  async 貼上幾筆外借(p) {
    await p.click(p.page.locator('.sidebar').getByText('外借紀錄', { exact: true }))
    await p.click(p.cell(2, 0)); await p.press('ControlOrMeta+v')
    // 沒貼上的格子直接標出原本要貼的內容。
    await p.page.getByRole('gridcell', { name: '麥克風？' }).waitFor()
    if (process.env.SHOT) { await p.page.screenshot({ path: `${process.env.SHOT}-paste.png` }) }
    await p.click('加進「設備」並填上')
    await p.page.getByText('剛才的格子也填好了').waitFor()
  },
  async 借出新設備(p) {
    await p.click(p.page.locator('.sidebar').getByText('外借紀錄', { exact: true }))
    await p.click(p.cell(4, 0)); await p.type('周書豪'); await p.press('Tab'); await p.type('掃描器'); await p.click('＋ 把「掃描器」加到「設備」')
    await p.click(p.page.locator('.new-linked, .toast').getByText('現在就填'))
    await p.click(p.page.locator('.panel .option-pills').getByText('電腦'))
    await p.click(p.page.locator('.panel').getByRole('button', { name: '儲存' }))
    await p.click(p.page.getByRole('gridcell', { name: '投影機 A' })); await p.type('投影機 甲'); await p.press('Enter')
    await p.page.getByText('2 筆「外借紀錄」也跟著顯示新的名稱「投影機 甲」').waitFor()
  },
  async 客戶來電(p) {
    await p.click(p.page.locator('.sidebar').getByText('客戶', { exact: true }))
    await p.click(p.page.getByRole('row', { name: /山海精機/ }).getByText('打開'))
    const panel = p.page.getByRole('complementary', { name: '單筆資料' })
    await panel.getByText('相關的「專案」').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-related.png` })
    const before = await panel.locator('.backlinks li').count()
    await p.click(panel.getByText('＋ 新增一筆'))
    await p.type('展場佈置'); if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-related-new.png` })
    await p.click(panel.getByRole('button', { name: '新增', exact: true }))
    await panel.getByText(`相關的「專案」（${before + 1}）`).waitFor(); await p.page.getByText('已新增「展場佈置」到「專案」').waitFor()
    // 從這裡走到新的那一筆，再走回來。
    await panel.getByRole('link', { name: '展場佈置' }).click(); await panel.getByRole('heading', { name: '展場佈置' }).waitFor()
    await panel.getByRole('link', { name: '「山海精機」' }).click(); await panel.getByRole('heading', { name: '山海精機' }).waitFor()
    p.answer = String(before + 1)
  },
  async 看懂怎麼連(p) {
    await p.click(p.page.getByRole('button', { name: '資料庫選項' })); await p.click(p.page.getByRole('button', { name: /^表格之間的關係/ }))
    await p.page.getByRole('listitem').filter({ hasText: /^專案\s*有很多\s*工作/ }).waitFor()
    await p.page.getByRole('listitem').filter({ hasText: /^客戶\s*有很多\s*專案/ }).waitFor()
    p.answer = '工作連到專案；一個客戶可以有好幾個專案'
  },
  async 該放哪裡(p) {
    await p.click('＋ 新增表格'); await p.click('貼上資料'); await p.press('Control+v')
    await p.page.getByText('建議放進「專案」').waitFor()
    await p.click('新增 1 筆、修改 1 筆')
    await p.page.getByRole('heading', { name: '專案' }).waitFor()
  },
  async 交給主管(p) {
    await p.click('篩選'); await p.click(p.page.locator('.field-choices').getByText('合作中'))
    await p.page.getByText('共 3 筆').waitFor()
    const download = p.page.waitForEvent('download')
    await p.click(p.page.locator('[data-use=tools]')); await p.click(p.page.locator('[data-use=download]'))
    await download
  },
  async 看進度(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('看板', { exact: true }))
    await p.click('建立看板')
    await p.drag(p.page.getByRole('button', { name: '會員系統更新' }), p.page.getByRole('region', { name: '進行中' }))
    await p.page.getByText('已把「會員系統更新」移到「進行中」').waitFor()
  },
  async 分享給同事(p) {
    await p.click('邀請同事、設定權限')
    await p.type('mei@example.com')
    await p.click('邀請')
    await p.click('複製連結')
    await p.page.getByRole('button', { name: '已複製' }).waitFor()
    // 小美打開連結，設定密碼後就能看到資料，不必輸入資料庫帳號。
    const context = await p.page.context().browser()!.newContext({ locale: 'zh-TW', viewport: { width: 1200, height: 760 } })
    const mei = await context.newPage()
    await mei.goto(await p.page.getByLabel('設定連結').inputValue())
    await mei.getByLabel(/^密碼/).fill('mei-password-1')
    await mei.getByRole('button', { name: '完成並登入' }).click()
    await mei.locator('.home-tables').getByRole('button', { name: /^客戶/ }).click()
    await mei.getByRole('gridcell', { name: '山海精機' }).waitFor()
    if (process.env.SHOT) await mei.screenshot({ path: `${process.env.SHOT}-mei.png` })
    expect(await mei.getByText('新增一筆').count()).toBe(0)
    await context.close()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-me.png` })
  },
  async 畫每月花費(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('圖表', { exact: true }))
    await p.click('每月費用')
    await p.click('建立圖表')
    await p.page.getByRole('button', { name: '2026/08' }).waitFor()
    p.answer = '8 月'
  },
  async 圖上找原因(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('各地點')
    await p.page.locator('.legend').waitFor()
    const at = (await p.page.locator('.legend > span').allTextContents()).findIndex((t) => t.trim() === '待處理')
    await p.click(p.page.getByRole('button', { name: /^三樓辦公區/ }).locator(`[data-series="${at}"]`))
    await p.page.getByText('三樓辦公區、待處理').waitFor()
    await p.page.locator('.pick li strong').first().waitFor()
    p.answer = `三樓辦公區：${(await p.page.locator('.pick li strong').allTextContents()).join('、')}`
  },
  async 做維修月報(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('報告', { exact: true })); await p.click('建立報告')
    // 建好就有費用加總、每月費用的圖和存好的清單，不必一個一個放。
    await expect.poll(() => p.page.locator('.tile').count()).toBe(5)
    // 兩張圖並排，放在清單前面。
    await expect.poll(() => p.page.locator('.tiles > :nth-child(-n+2) .chart').count()).toBe(2)
    await p.click('列印或存成 PDF'); await p.click('印出來')
    await p.page.locator('html[data-print]').waitFor()
    await p.print()
    expect(p.printed[0]).toContain('每月費用')
    expect(p.printed[0]).not.toContain('放進')
  },
  async 這個月花多少(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('報告', { exact: true })); await p.click('建立報告')
    await expect.poll(() => p.page.locator('.tile-number').first().innerText()).toMatch(/這個月（12 月）[^]*36,590[^]*比上個月多 3,150（上個月 33,440）/)
    p.answer = '這個月 36,590，上個月 33,440'
  },
  async 後面跟著延(p) {
    await PATHS.工期往後延!(p)
    await p.click('「搬遷、驗收」也延 3 天')
    await p.page.getByRole('button', { name: /^驗收，2027\/01\/17/ }).waitFor()
  },
  async 報告清單改欄位(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('維修月報')
    await p.click(p.page.locator('.tile-list').getByRole('button', { name: '「還沒修好的」的選項' })); await p.click('挑要列哪些欄位')
    await p.click(p.page.locator('dialog').getByText('狀態', { exact: true })); await p.click(p.page.locator('dialog').getByText('費用', { exact: true })); await p.click('儲存')
    await expect.poll(() => p.page.locator('.tile-list th').allTextContents()).toEqual(['項目', '地點', '報修日'])
    await p.page.getByText('大家看到的都是這樣').waitFor()
  },
  async 和去年比(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('每月費用'); await p.click('調整'); await p.click(p.page.getByLabel('和去年同月比'))
    p.answer = await p.page.locator('.compared').innerText()
    expect(p.answer).toMatch(/1 到 12 月合計 501,700，比前一年同期多 [\d,]+（\+\d+%）/)
    // 三月的兩條各自看得到是哪些資料。
    await p.page.getByRole('button', { name: /^3 月：2025 年 .*，2026 年 37,020$/ }).locator('[data-series="1"]').click()
    await p.page.getByRole('complementary', { name: '「2026 年 3 月」的資料' }).getByText('7 筆，點一下').waitFor()
    await p.click('更新「每月費用」，大家都會看到')
    await p.page.getByText('已儲存「每月費用」').waitFor()
  },
  async 每月各地點花費(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('圖表', { exact: true }))
    await p.click('每月各地點費用（像 Excel 的對照表）'); await p.click('建立圖表')
    const head = p.page.locator('.cross thead th'), row = p.page.locator('.cross tbody tr').filter({ hasText: '2026/08' })
    await row.waitFor()
    p.answer = await row.locator('td').nth((await head.allTextContents()).indexOf('倉庫') - 1).innerText()
  },
  async 補交上上個月月報(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('維修月報')
    await p.choose('只看某段時間', '2026 年 10 月')
    const money = p.page.locator('.tile-number').first()
    await expect.poll(() => money.innerText()).toMatch(/2026 年 10 月[^]*32,010[^]*比 9 月多/)
    // 圖也只算那個月，三個地方加起來和上面的數字一樣。
    await expect.poll(async () => (await p.page.locator('.tiles .chart').innerText()).match(/[\d,]{5,}/g)?.reduce((s, n) => s + Number(n.replaceAll(',', '')), 0)).toBe(32010)
    p.answer = (await money.innerText()).match(/32,010/)![0]
    await p.click('列印或存成 PDF'); await p.click('印出來')
    await p.page.locator('html[data-print]').waitFor()
    await p.print()
    expect(p.printed[0]).toContain('維修月報：2026 年 10 月')
  },
  async 報告設預算(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('維修月報')
    const tile = p.page.locator('.tile-number').first()
    await p.click(tile.getByRole('button', { name: '「維修紀錄」的選項' })); await p.click('改標題、時間、單位或預算')
    await p.type('本月維修費')
    await p.press('Tab'); await p.type('元'); await p.choose('目標或預算', '預算或上限：不能超過'); await p.click(p.page.getByLabel('不能超過多少')); await p.type('40,000')
    await p.click('儲存')
    await expect.poll(() => tile.innerText()).toMatch(/本月維修費[^]*36,590 元[^]*預算 40,000 元，還剩 3,410 元/)
  },
  async 打字延後兩週(p) {
    await p.click(p.page.locator('.sidebar').getByText('裝修工程', { exact: true }))
    await p.click('工程進度'); await p.click('挑幾件延後或提前')
    await p.choose('哪一件', '油漆（2027/01/04 到 2027/01/08）')
    await p.click(p.page.getByLabel('幾天', { exact: true })); await p.type('14')
    await p.page.getByText('時間重疊').last().waitFor()
    await p.click('排在後面的「搬遷、驗收」也一起')
    await p.click('3 件都延後 14 天')
    await p.page.getByText('已把「油漆、搬遷、驗收」延後 14 天').waitFor()
  },
  async 印工程進度(p) {
    await p.click(p.page.locator('.sidebar').getByText('裝修工程', { exact: true }))
    await p.click('工程進度'); await p.click(p.page.locator('[data-use=tools]')); await p.click(p.page.locator('[data-use=print]'))
    await p.page.locator('html[data-print]').waitFor()
    await p.print()
    expect(p.printed[0]).toContain('裝修工程：工程進度')
    expect(p.printed[0]).toContain('01/04 到 01/08')
    // 工作要佔滿紙的寬度，不能擠成一小條。
    const box = await p.page.locator('.time-grid').boundingBox()
    expect(box!.width).toBeGreaterThan(950)
  },
  async 看上個月的紀錄(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('篩選'); await p.click(p.page.locator('.field-choices').getByText('報修日'))
    await p.click(p.page.getByRole('group', { name: '常用的時間' }).getByText('上個月'))
    await p.page.getByText('7 筆').first().waitFor()
    p.answer = '7 筆'
  },
  async 每月各一欄(p) {
    await p.click(p.page.locator('.sidebar').getByText('2026 部門費用', { exact: true }))
    await p.click(p.page.locator('.advice .primary'))
    await p.page.getByText('「合計」以後會自己加總').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-spread.png` })
    await p.click('就這樣改')
    await p.click('畫一張圖')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-draw.png` })
    await p.click('建立圖表')
    await p.page.getByRole('button', { name: '2026/03' }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-chart.png` })
    await p.click(p.page.locator('.sidebar').getByText('2026 部門費用', { exact: true }))
    await p.click(p.cell(4, 4)); await p.type('9000'); await p.press('Enter')
    await expect.poll(() => p.cell(4, 5).innerText()).toMatch(/27,?100/)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-wide.png` })
    // 從填寫的表也找得到剛畫的圖。
    await p.click(p.page.locator('.views').getByText('每月金額')); await p.page.getByText('51,800').waitFor()
  },
  async 填下一個月(p) {
    await p.click(p.page.locator('.sidebar').getByText('2026 部門費用', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '3月' }).getByRole('button', { name: '3月' }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-menu.png` })
    await p.click('加上「4月」')
    await p.page.getByText('已經加上「4月」').waitFor()
    await p.click(p.cell(0, 5)); await p.press('Control+v')
    await expect.poll(() => p.cell(2, 6).innerText()).toMatch(/83,?300/)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-april.png` })
  },
  async 填明年的(p) {
    await p.click(p.page.locator('.sidebar').getByText('2026 部門費用', { exact: true }))
    await p.click('＋ 新增欄位')
    await p.page.getByText('接著加「2027年1月」').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-year.png` })
    await p.click('加上 2027 年整年，12 個月')
    await p.page.getByText('已經加上「2027年1月」到「2027年12月」').waitFor()
    await p.click('先藏起 2027 年以前的月份')
    await p.page.getByRole('columnheader', { name: '2027年1月' }).waitFor(); await p.page.getByRole('gridcell', { name: '9,200' }).first().waitFor({ state: 'detached' })
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-year2.png` })
    // 隱藏欄位那裡也能整年顯示、整年藏起來。
    await p.click(p.page.getByRole('button', { name: /^隱藏欄位/ })); await p.click('顯示 2026 年的 12 個月'); await p.page.getByRole('gridcell', { name: '9,200' }).first().waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-year3.png` })
    await p.click('藏起 2026 年的 12 個月'); await p.press('Escape')
    await expect.poll(() => p.page.getByText(/左邊還有 \d+ 欄/).count()).toBe(0)
    await p.click(p.cell(0, 1)); await p.type('15000'); await p.press('Enter')
    await p.page.getByRole('gridcell', { name: /^15,?000$/ }).first().waitFor()
  },
  async 看時間有沒有撞(p) {
    await p.click(p.page.locator('.sidebar').getByText('裝修工程', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('時間軸', { exact: true })); await p.click('建立時間軸')
    // 陳先生那一列疊成兩層，其他人都只有一層。
    const row = (name: string) => p.page.getByRole('group', { name, exact: true }).evaluate((e) => e.getBoundingClientRect().height)
    await expect.poll(() => row('陳先生')).toBeGreaterThan(60)
    expect(await row('林小姐')).toBeLessThan(45)
    p.answer = (await p.page.locator('.clashes li').allTextContents()).join()
    expect(p.answer).toBe('陳先生：「水電配置」和「隔間施工」，2026/12/12 到 2026/12/14')
  },
  async 工期往後延(p) {
    await p.click(p.page.locator('.sidebar').getByText('裝修工程', { exact: true }))
    await p.click('工程進度')
    const bar = p.page.getByRole('button', { name: /^油漆，2027\/01\/04 到/ })
    await bar.waitFor()
    // 滑鼠拖三天的寬度。
    const box = (await bar.boundingBox())!, day = (box.width + 6) / 5
    p.steps++
    await p.page.mouse.move(box.x + 30, box.y + 10); await p.page.mouse.down(); await p.page.mouse.move(box.x + 30 + day * 3, box.y + 10, { steps: 6 }); await p.page.mouse.up()
    await p.page.getByText('已把「油漆」改成 2027/01/07 到 2027/01/11').waitFor()
    // 延到 1/11 就和同一天開始的搬遷撞在一起，問要不要一起延。
    await p.page.getByText('現在和後面的「搬遷」時間重疊').waitFor()
    await p.page.getByRole('button', { name: '「搬遷、驗收」也延 3 天' }).waitFor()
  },
  async 看照片找設備(p) {
    await p.click(p.page.locator('.sidebar').getByText('可借設備', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('圖庫', { exact: true })); await p.click('建立圖庫')
    await expect.poll(() => p.page.locator('.photo img').evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length)).toBe(12)
  },
  async 過期標紅(p) {
    await p.click(p.page.locator('.sidebar').getByText('儀器清單', { exact: true }))
    await p.click(p.page.locator('[data-use=tools]')); await p.click(p.page.locator('[data-use=mark]')); await p.click(p.page.locator('.field-choices').getByText('下次校驗日'))
    await p.click('儲存')
    await p.page.getByText('已經上色').waitFor()
    // 顏色和實際過期的筆數相同。
    expect(await p.page.locator('.grid td[data-mark][data-hue="7"][data-cell$="-0"]').count()).toBe(4)
    // 固定在左邊的欄位也要有顏色。
    const shades = await p.page.locator('.grid tr:has(td[data-mark]) >> nth=0').locator('td[data-mark]').evaluateAll((cells) => cells.map((c) => getComputedStyle(c).backgroundColor))
    expect(new Set(shades).size).toBe(1)
  },
  async 看起來像錢(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '費用' })); await p.click('顯示成金額、百分比…')
    await p.choose('顯示成', 'money')
    await p.click('儲存')
    await p.page.getByRole('gridcell', { name: 'NT$1,200' }).first().waitFor()
  },
  async 報廢要醒目(p) {
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '狀態' })); await p.click('標籤的顏色')
    await p.click(p.page.getByRole('group', { name: '「報廢」的顏色' }).getByRole('button', { name: '紅', exact: true }))
    await p.click('儲存')
    const red = p.page.locator('.grid .chip[data-hue="7"][data-strong]')
    await red.first().waitFor()
  },
  async 排時程(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('日曆', { exact: true }))
    await p.click('建立日曆')
    await p.drag(p.page.getByRole('button', { name: '門市庫存盤點' }), p.page.getByRole('listitem', { name: '2027/01/20' }))
    await p.page.getByText('已把「門市庫存盤點」改到 2027/01/20').waitFor()
  },
  async 畫行事曆(p) {
    await p.click(p.page.locator('.sidebar').getByText('裝修工程', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('日曆', { exact: true })); await p.click('建立日曆')
    await p.click(p.page.getByRole('button', { name: '下個月' }))
    // 搬到同一個人還有別的事的那幾天，要說出是哪一件。
    await p.page.getByRole('button', { name: /^搬遷，/ }).dragTo(p.page.getByRole('listitem', { name: '2027/01/06' }))
    await p.page.getByText('黃小姐這幾天還有「家具採購」').waitFor()
    await p.page.getByRole('button', { name: '搬遷，2027/01/06 到 2027/01/08' }).waitFor()
    await p.drag(p.page.getByRole('button', { name: /^搬遷，/ }), p.page.getByRole('listitem', { name: '2027/01/13' }))
    await p.page.getByText('已把「搬遷」改到 2027/01/13 到 2027/01/15').waitFor()
    await p.page.getByRole('button', { name: '搬遷，2027/01/13 到 2027/01/15' }).waitFor()
    // 三個月排在一起時，跨月的在兩個月都看得到。
    await p.page.getByRole('button', { name: '上個月' }).click(); await settings(p.page); await p.page.getByLabel('一次看幾個月').selectOption('3')
    await p.page.getByRole('heading', { name: '2027 年 2 月' }).waitFor()
    await p.page.getByRole('button', { name: /^家具採購，2026\/12\/15 到 2027\/01\/08/ }).nth(3).waitFor()
  },
  async 請同事填(p) {
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('表單', { exact: true }))
    await p.click(p.page.getByLabel('合作中', { exact: true })); await p.click(p.page.getByLabel('「聯絡人」必填'))
    await p.click('建立表單')
    await p.click(p.page.locator('.form-sheet').getByLabel(/^名稱/)); await p.type('海岸書店'); await p.press('Tab')
    await p.type('零售'); await p.press('Enter'); await p.press('Tab'); await p.type('鄭小姐')
    await p.click('送出')
    await p.page.getByRole('heading', { name: '已送出' }).waitFor()
  },
  async 選了其他才問原因(p) {
    await p.click(p.page.locator('.sidebar').getByText('採購申請', { exact: true })); await p.click('我要採購'); await p.click('修改表單')
    await p.click(p.page.getByRole('button', { name: '「說明」依答案決定' })); await p.choose('什麼時候問「說明」？', '看「用途」的答案')
    await p.click(p.page.locator('.form-rule').getByRole('button', { name: '其他' })); await p.choose('問的時候，一定要填嗎？', '一定要填')
    await p.click(p.page.getByRole('button', { name: '「報價單號」依答案決定' })); await p.choose('一定要填嗎？', '看「金額」的答案')
    await p.click(p.page.getByLabel('「金額」多少必填')); await p.type('5000')
    expect((await p.page.getByLabel('「金額」多少必填').boundingBox())!.width).toBeGreaterThan(100)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-number.png` })
    await p.click('儲存')
    const sheet = p.page.locator('.form-sheet')
    await p.click(sheet.getByLabel(/^用途/)); await p.click(p.page.locator('.choices').getByText('設備'))
    await p.click(sheet.getByLabel(/^金額/)); await p.type('6000'); await p.press('Tab'); await p.type('Q-77'); await p.click('送出')
    await p.page.getByRole('heading', { name: '已送出' }).waitFor()
    p.answer = '不會看到'
  },
  async 各部門人數(p) {
    await p.click(p.page.locator('.sidebar').getByText('通訊錄', { exact: true }))
    await p.click('分組'); await p.click(p.page.locator('.field-choices').getByText('部門'))
    await p.choose('每一組裡再依哪個欄位分組', '身分')
    await p.click('只看每組的筆數與合計')
    await p.page.locator('tr.group.inner').first().waitFor()
    await expect.poll(() => p.page.locator('tbody tr:not(.group)').count()).toBe(0)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-fold.png` })
    await p.click('把這個畫面存起來'); await p.type('各部門人數'); await p.press('Enter')
    await p.page.locator('.views').getByText('各部門人數').waitFor()
    // 點一組就看到裡面的人，再點一次收回去；不會改到大家共用的畫面。
    const inner = p.page.locator('tr.group.inner button[aria-expanded]').first()
    await inner.click()
    await p.page.getByRole('gridcell', { name: /同事/ }).first().waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-open.png` })
    expect(await p.page.getByText('大家都會看到').count()).toBe(0)
    await inner.click()
    await expect.poll(() => p.page.locator('tbody tr:not(.group)').count()).toBe(0)
  },
  async 各狀態預算(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.click('分組'); await p.click(p.page.locator('.field-choices').getByText('狀態'))
    await p.choose(p.page.getByLabel('「預算」的合計').first(), '加總')
    await p.page.locator('tr.group', { hasText: '進行中' }).getByText('1,310,000').waitFor()
    await p.page.locator('tfoot').getByText('1,990,000').waitFor()
    // 改了金額，合計跟著變，不必重新整理。
    await p.page.getByRole('gridcell', { name: '480,000' }).dblclick()
    await p.page.keyboard.press('ControlOrMeta+a'); await p.page.keyboard.type('480001'); await p.page.keyboard.press('Enter')
    await p.page.locator('tr.group', { hasText: '進行中' }).getByText('1,310,001').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-group.png` })
    await p.click('把這個畫面存起來'); await p.type('各狀態預算'); await p.press('Enter')
  },
  async 調整版面(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    const head = (name: string) => p.page.locator(`th[data-field="${name}"]`)
    await p.slide(head('截止日'), head('客戶'), 10)
    await expect.poll(() => p.page.locator('th[data-field]').evaluateAll((x) => x.map((h) => h.getAttribute('data-field')).join())).toMatch(/^名稱,截止日,客戶/)
    await head('說明').locator('.resizer').scrollIntoViewIfNeeded()
    // 停下來後會對齊欄位的邊緣。
    await p.page.waitForTimeout(300)
    await p.slide(head('說明').locator('.resizer'), head('說明').locator('.resizer'), 120)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-layout.png` })
    // 重新整理後還在。
    await expect.poll(async () => { await p.page.reload(); return (await head('說明').boundingBox())?.width }, { timeout: 5000 }).toBeGreaterThan(260)
  },
  async 一人多專長(p) {
    await p.click('＋ 新增欄位'); await p.type('在意'); await p.choose('類型', '複選（可以挑好幾個選項）')
    await p.click(p.page.getByLabel('選項 1')); await p.type('價格'); await p.press('Enter'); await p.type('品質'); await p.press('Enter'); await p.type('交期')
    await p.click(p.page.getByRole('button', { name: '新增', exact: true }))
    const option = (name: string) => p.page.locator('.choices li', { hasText: name })
    await p.doubleClick(p.cell(0, 4)); await p.click(option('品質'))
    // 挑了以後選項不能移動位置，否則下一下會點錯。
    const box = await option('交期').boundingBox()
    await p.click(option('交期')); expect(await option('交期').boundingBox()).toEqual(box)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-multi.png` })
    await p.click(p.page.locator('.choices').getByText('選好了'))
    await p.doubleClick(p.cell(1, 4)); await p.click(option('價格')); await p.click(p.page.locator('.choices').getByText('選好了'))
    // 網址旁邊有打開的按鈕，不必另外設定欄位類型。
    await p.page.locator('[data-cell="2-2"]').click(); await p.page.keyboard.type('www.example.com'); await p.page.keyboard.press('Enter')
    expect(await p.page.locator('[data-cell="2-2"] a').getAttribute('href')).toBe('https://www.example.com')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-multi2.png` })
  },
  async 誰改了預算(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.click(p.page.getByLabel('打開「產線看板」')); await p.click('誰改過這筆資料、改回原本的內容')
    await p.page.getByText('me@example.com').first().waitFor()
    // 打開後要直接看得到，不必自己往下捲。
    await expect.poll(async () => { const b = await p.page.getByLabel('把「預算」改回 480,000').boundingBox(); return b !== null && b.y < 640 }).toBe(true)
    if (process.env.SHOT) { await p.page.screenshot({ path: `${process.env.SHOT}-history.png` }) }
    await p.click(p.page.getByLabel('把「預算」改回 480,000'))
    await p.page.getByText('已把「預算」改回 480,000').waitFor()
  },
  async 指定負責人(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    // 表格右邊的「＋ 新增欄位」在畫面外時，從選單也找得到。
    await p.click(p.page.getByLabel('表格選項')); await p.click('新增欄位'); await p.type('負責人'); await p.choose('類型', 'person')
    await p.click(p.page.getByRole('button', { name: '新增', exact: true }))
    await p.page.locator('th[data-field="負責人"]').waitFor()
    await p.doubleClick(p.page.locator('tr', { hasText: '會員系統更新' }).locator('td[data-kind=person]'))
    await p.click(p.page.locator('.choices').getByText('me@example.com'))
    await p.page.locator('.chip', { hasText: /^me$/ }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-person.png` })
  },
  async 快截止提醒(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.page.getByRole('heading', { name: '專案', exact: true }).waitFor()
    await p.click(p.page.locator('[data-use=tools]')); await p.click(p.page.locator('[data-use=remind]')); await p.fill('提前幾天提醒', '60')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-remind.png` })
    await p.click('開始提醒')
    const badge = p.page.locator('[data-guide=todo] .count')
    await p.page.getByText('共 1 筆').waitFor(); await expect.poll(() => badge.textContent()).toBe('1')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-remind2.png` })
    // 不必自己算還有幾天。
    expect(await p.page.locator('td .due').allTextContents()).toEqual([expect.stringMatching(/^(剩|過了) \d+ 天$|^今天$/)])
    // 重新打開、改看別張表，仍然看得到；日期改了數字也跟著變。
    await p.page.goto(p.page.url().split('#')[0]!); await p.page.reload()
    await expect.poll(() => badge.textContent(), { timeout: 8000 }).toBe('1')
    await p.page.locator('.sidebar').getByText('專案', { exact: true }).click()
    await p.page.getByLabel('打開「門市庫存盤點」').click(); await p.page.getByRole('button', { name: '刪除這筆' }).click(); await p.page.getByRole('button', { name: '只刪這一筆' }).click()
    await expect.poll(() => badge.count()).toBe(0)
  },
  async 接上報表(p) {
    await p.click(p.page.getByLabel('資料庫選項'))
    await p.click('給其他程式或 AI 使用')
    await p.type('每月報表')
    await p.click(p.page.getByRole('radio', { name: '報表工具' }))
    await p.click('建立帳號')
    await p.click('複製')
    await p.page.getByRole('button', { name: '已複製' }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-app.png` })
    p.answer = await p.page.evaluate(() => navigator.clipboard.readText())
  },
  async 'AI 查資料'(p) {
    await p.click(p.page.getByLabel('資料庫選項'))
    await p.click('給其他程式或 AI 使用')
    await p.type('客服的 AI 助理')
    await p.click(p.page.locator('dialog .people').getByText('客戶', { exact: true }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-key.png` })
    await p.click('建立金鑰')
    await p.click('複製')
    await p.page.getByRole('button', { name: '已複製' }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-key-done.png` })
    p.answer = await p.page.evaluate(() => navigator.clipboard.readText())
  },
  async '讓 AI 幫忙改'(p) {
    await p.click(p.page.getByLabel('資料庫選項'))
    await p.click(p.page.getByRole('button', { name: /你的帳號與設定/ })); await p.click('讓我的 AI 幫忙')
    await p.page.getByLabel('給哪個 AI 用').waitFor()
    await p.type('我的助理')
    await p.click(p.page.getByRole('checkbox', { name: /^新增與修改資料/ }))
    await p.click(p.page.locator('dialog .people').getByText('客戶', { exact: true }))
    await p.choose('可以用多久', '30')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-mine.png` })
    await p.click('建立金鑰')
    await p.click('複製')
    await p.page.getByRole('button', { name: '已複製' }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-mine-done.png` })
    p.answer = await p.page.evaluate(() => navigator.clipboard.readText())
  },
  async '同意 AI 的修改'(p) {
    await p.click(p.page.locator('[data-guide=todo]')); await p.click(p.page.locator('.todo-line').filter({ hasText: '想在「客戶」新增 21 筆' }).getByRole('button'))
    if (process.env.SHOT) { await p.page.getByText('新客戶 21').waitFor(); await p.page.screenshot({ path: `${process.env.SHOT}-review.png` }) }
    await p.click('21 筆都對')
    await p.page.getByText('新增了 21 筆').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-reviewed.png` })
    await p.page.getByRole('button', { name: '復原', exact: true }).first().waitFor()
    await p.click(p.page.locator('[data-guide=todo]')); await p.click(p.page.locator('.todo-line').filter({ hasText: '想在「工作」新增 21 筆' }).getByRole('button'))
    await p.click('全部不要')
    await p.page.getByText('沒有新增，「工作」維持原樣').waitFor()
    await p.page.getByText('等你確認').first().waitFor({ state: 'detached' })
    await p.page.getByLabel('資料庫選項').click()
    await p.page.locator('.menu').getByText('讓我的 AI 幫忙').click()
    await p.page.getByText('你沒有同意').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-list.png` })
  },
  async 寫說明(p) {
    await p.click(p.page.getByRole('columnheader', { name: '產業' })); await p.click('寫說明')
    await p.type('統計用的分類，照財務部的寫法')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-notes.png` })
    await p.click('儲存')
    await p.page.getByText('說明已經儲存').waitFor()
    await p.page.getByRole('columnheader', { name: '產業' }).click()
    await p.page.locator('.menu').getByText('照財務部的寫法').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-noted.png` })
  },
  async 一起維護(p) {
    await p.click('邀請同事、設定權限')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-invite.png` })
    // 要用到資料庫帳號的選項收在「更改」裡，選單只有兩個等級。
    expect(await p.page.getByLabel(/^對方可以做什麼/).locator('option').count()).toBe(2)
    await p.type('che@example.com')
    await p.choose('對方可以做什麼', 'edit')
    await p.click('邀請')
    await p.click('複製連結')
    // 收起來的選項仍然能用。
    await p.page.getByRole('button', { name: '再邀請別人' }).click(); await p.page.getByLabel('分享給誰').fill('own@example.com')
    await p.page.locator('.scope > summary').click()
    await p.page.getByLabel(/^對方已經有自己的/).check()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-own.png` })
    await p.page.getByRole('button', { name: '邀請', exact: true }).click()
    await p.page.getByRole('button', { name: /^已經在用的人/ }).click()
    await p.page.getByText('尚未輸入帳號').waitFor()
  },
  async 讓他自己建(p) {
    await p.click('邀請同事、設定權限')
    await p.click(p.page.getByRole('button', { name: /^已經在用的人/ }))
    await p.choose(p.page.getByLabel('che@example.com 的權限'), 'edit')
    await p.page.getByText('已把 che@example.com 改成「可以改」').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-create.png` })
  },
  async 同事貼上成新表(p) {
    await p.click('＋ 新增表格'); await p.click('貼上資料'); await p.press('Control+v')
    // 先當草稿；選了正式，才說誰看得到。
    await p.page.locator('.stage-pick').getByText('正式', { exact: true }).click(); await p.page.getByText('這個資料庫的同事都看得到新表').waitFor()
    await p.page.locator('.stage-pick').getByText('草稿', { exact: true }).click()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-colleague.png` })
    await p.click(p.page.getByLabel('新表的名稱')); await p.type('社團')
    await p.click('建立並放入 3 筆')
    await p.page.getByText('已建立「社團」').waitFor()
  },
  async 只看業務部(p) {
    await p.click('邀請同事、設定權限')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-members.png` })
    await p.click(p.page.getByRole('button', { name: /^已經在用的人/ }))
    await p.click(p.page.getByLabel('mei@example.com 看得到哪些資料'))
    await p.choose('哪一張表', '通訊錄')
    await p.click(p.page.locator('dialog .field-choices').getByText('部門'))
    await p.page.locator('dialog .condition input').click()
    await p.type('業務'); await p.press('Enter')
    await p.page.getByText('對方看得到 107 筆').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-limit.png` })
    await p.click('儲存')
    await p.page.getByText(/「通訊錄」只看部門是「業務」/).waitFor()
    // 條件再長，權限和移除也要看得到。
    const people = p.page.locator('.people')
    expect(await people.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-members2.png` })
  },
  async 藏起薪資(p) {
    await p.click('邀請同事、設定權限')
    await p.click(p.page.getByRole('button', { name: /^已經在用的人/ }))
    await p.click(p.page.getByLabel('mei@example.com 看得到哪些資料'))
    await p.choose('哪一張表', '薪資')
    await p.click('完全不給看這張表')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-hide.png` })
    await p.click('儲存')
    await p.page.getByText('看不到「薪資」').waitFor()
  },
  async 薪水不給看手機遮一半(p) {
    await p.click('邀請同事、設定權限')
    await p.click(p.page.getByRole('button', { name: /^已經在用的人/ }))
    await p.click(p.page.getByLabel('mei@example.com 看得到哪些資料'))
    await p.choose('哪一張表', '名冊')
    await p.choose('「手機」看不看得到', 'mask')
    await p.page.getByText('會看到 0912-***-678').waitFor()
    await p.choose('「月薪」看不看得到', 'hide')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-columns.png` })
    await p.click('儲存')
    await p.page.getByText('「名冊」看不到「月薪」，遮住「手機」').waitFor()
  },
  async 整批換部門(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊'))
    await p.fill('搜尋這張表', '資訊')
    await p.page.getByText('共 20 筆').waitFor()
    await p.click(p.page.getByLabel('全選'))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-bulk0.png` })
    await p.click('一起修改')
    await p.click(p.page.locator('dialog .field-choices').getByText('部門'))
    await p.type('資訊部')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-bulk.png` })
    await p.click('改 20 筆')
    await p.page.getByText('已改好 20 筆').waitFor()
  },
  async 一人離職一人報到(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊'))
    await p.click(p.page.getByLabel('打開「黃淑芬」'))
    await p.click('刪除這筆')
    await p.page.getByText('共 59 筆').waitFor()
    await p.click(p.cell(59, 0))
    for (const [i, text] of ['7001', '趙子涵', '業務部', '2999'].entries()) { await p.type(text); await p.press('Tab'); if (i === 0) await p.page.waitForTimeout(100) }
    await p.press('Tab')
    await p.type('2026/12/28'); await p.press('Enter')
  },
  async 手機改分機(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊'))
    await p.fill('搜尋這張表', '張雅婷')
    await p.page.getByText('共 1 筆').waitFor()
    await p.click(p.page.locator('.card'))
    await p.page.locator('.panel').getByLabel('分機').fill('3355'); p.steps += 2
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-link-phone.png` })
    await p.click('儲存')
    await p.page.getByText('已儲存').waitFor()
  },
  async 最近到職(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊'))
    await p.click('篩選'); await p.click(p.page.locator('.field-choices').getByText('到職日'))
    await p.type('2026/10/1')
    await p.page.getByText('共 3 筆').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-since.png` })
    p.answer = await p.page.locator('.grid tbody').innerText()
  },
  async 誰漏填手機(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊'))
    await p.click('篩選'); await p.click(p.page.locator('.field-choices').getByText('手機')); await p.choose('條件', '是空白')
    await p.page.getByText('共 3 筆').waitFor()
    p.answer = await p.page.locator('.grid tbody').innerText()
  },
  async 印出來貼牆上(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊'))
    await p.fill('搜尋這張表', '品保')
    await p.page.getByText(/共 (9|10|11) 筆/).waitFor()
    await p.click(p.page.locator('[data-use=tools]')); await p.click('隱藏欄位'); await p.click(p.page.locator('.popover').getByText('手機'))
    await p.click(p.page.locator('[data-use=tools]')); await p.click(p.page.locator('[data-use=print]')); await p.click('印出來')
    await p.page.locator('html[data-print]').waitFor()
    await p.print()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-print.png` })
    expect(p.printed[0]).toContain('分機')
    expect(p.printed[0]).not.toContain('下載')
  },
  async 傳一筆給同事(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊'))
    await p.fill('搜尋這張表', '李家豪')
    await p.page.getByText('共 1 筆').waitFor()
    await p.click(p.page.getByLabel('打開「李家豪」'))
    await p.click('複製這一筆的連結')
    await p.page.getByText('已複製').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-link.png` })
  },
  async 名冊先不給看(p) {
    await p.click('＋ 新增表格'); await p.click('貼上資料'); await p.press('Control+v')
    await p.fill('新表的名稱', '緊急聯絡')
    // 阿哲現在就要查，所以直接當正式的，只不給小美看。
    await p.click(p.page.getByRole('radio', { name: /正式/ })); await p.click(p.page.getByRole('checkbox', { name: /mei@example.com/ }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-audience.png` })
    await p.click('建立並放入 3 筆')
    await p.page.getByText('mei@example.com 看不到').waitFor()
    await p.page.getByLabel('打開「林小安」').waitFor()
    await p.page.getByRole('gridcell', { name: '6012', exact: true }).waitFor()
  },
  async 算每筆金額(p) {
    await p.click(p.page.locator('.sidebar').getByText('採購清單', { exact: true }))
    await p.click('＋ 新增欄位'); await p.type('小計')
    await p.page.getByText('筆記型電腦：3 × 32,000 ＝ 96,000').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-formula.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('gridcell', { name: '4,500' }).waitFor()
    await p.click(p.cell(1, 1)); await p.type('12'); await p.press('Enter')
    await p.page.getByRole('gridcell', { name: '5,400' }).waitFor()
  },
  async 帶出設備資訊(p) {
    await p.click(p.page.locator('.sidebar').getByText('借用紀錄', { exact: true }))
    await p.click('＋ 新增欄位'); await p.choose('類型', '帶出「設備」的內容（存放地點、保管人、購買日期）')
    await p.click(p.page.locator('dialog').getByRole('checkbox', { name: '存放地點' })); await p.click(p.page.locator('dialog').getByRole('checkbox', { name: '保管人' }))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-lookup.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('gridcell', { name: '資訊室' }).waitFor()
    // 從原本的「設備」欄位也能調整；名稱打成對方的欄位時會自動判斷。
    await p.page.getByRole('columnheader', { name: '設備' }).getByRole('button').click(); await p.page.getByText('改名稱、類型或選項').click()
    await p.page.locator('dialog').getByRole('checkbox', { name: '保管人' }).uncheck()
    await p.page.getByRole('button', { name: '儲存' }).click()
    await expect.poll(() => p.page.getByRole('columnheader', { name: '保管人' }).count()).toBe(0)
    await p.page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await p.page.getByLabel('名稱', { exact: true }).fill('保管人')
    expect(await p.page.locator('dialog').getByRole('checkbox', { name: '保管人' }).isChecked()).toBe(true)
    await p.page.locator('dialog .primary').click()
    await p.page.getByRole('columnheader', { name: '保管人' }).waitFor()
  },
  async 數借用次數(p) {
    await p.click(p.page.locator('.sidebar').getByText('設備', { exact: true }))
    await p.click('＋ 新增欄位'); await p.choose('類型', '統計「借用紀錄」（有幾筆、合計多少、最晚哪一天）')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-rollup.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('columnheader', { name: '借用紀錄筆數' }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-rollup2.png` })
    // 之後可以改成統計別的內容。
    await p.page.getByRole('columnheader', { name: '借用紀錄筆數' }).getByRole('button').click(); await p.page.getByText('修改怎麼算、名稱').click()
    await p.page.getByLabel('統計什麼').selectOption('借出日期：最晚')
    await p.page.getByRole('button', { name: '儲存' }).click()
    await p.page.getByRole('gridcell', { name: '2026/12/15' }).waitFor()
    await p.page.getByRole('columnheader', { name: '最晚的借出日期' }).getByRole('button').click(); await p.page.getByText('修改怎麼算、名稱').click()
    await p.page.getByLabel('統計什麼').selectOption('有幾筆')
    await p.page.getByRole('button', { name: '儲存' }).click()
    await expect.poll(() => p.page.getByRole('gridcell', { name: '2026/12/15' }).count()).toBe(0)
  },
  async 挑好幾位(p) {
    await p.click(p.page.locator('.sidebar').getByText('專案', { exact: true }))
    await p.click('＋ 新增欄位'); await p.type('參與同仁'); await p.choose('類型', 'links')
    // 名稱像「同仁」，就先選好那張表。
    expect(await p.page.locator('dialog').getByLabel('從「同仁」挑選').isChecked()).toBe(true)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-links.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.getByRole('columnheader', { name: '參與同仁' }).waitFor()
    const cell = p.page.locator('tr', { hasText: '會員系統更新' }).locator('td[data-kind=links]')
    // 新的欄位不必自己捲過去找。
    await expect.poll(async () => { const box = (await cell.boundingBox())!; return box.x + box.width <= p.page.viewportSize()!.width }).toBe(true)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-links4.png` })
    await p.click(cell); await p.click(cell.locator('.arrow'))
    for (const name of ['陳大文', '林小安']) await p.click(p.page.locator('.choices').getByText(name))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-links2.png` })
    await p.click(p.page.locator('.choices').getByText('選好了'))
    await p.page.setViewportSize({ width: 900, height: 700 })
    // 畫面再窄，也看得到「新增欄位」。
    const add = (await p.page.getByRole('button', { name: '＋ 新增欄位' }).boundingBox())!
    expect(add.x + add.width).toBeLessThanOrEqual(900)
    await expect.poll(() => cell.locator('.linked').allTextContents()).toEqual(['林小安', '陳大文'])
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-links3.png` })
  },
  async 再加一位(p) {
    await p.click(p.page.locator('.sidebar').getByText('活動', { exact: true }))
    // 先試著在原本的格子多挑一位的人，會看到要怎麼做。
    await p.doubleClick(p.page.locator('tr', { hasText: '年度健檢' }).locator('td[data-kind=link]'))
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-many0.png` })
    await p.click(p.page.locator('.choices').getByText('還有別的？改成可以挑好幾個'))
    await p.page.getByText('原本挑好的都會保留').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-many.png` })
    await p.click(p.page.locator('dialog .primary'))
    await p.page.locator('dialog').waitFor({ state: 'detached' })
    const cell = p.page.locator('tr', { hasText: '新人說明會' }).locator('td[data-kind=links]')
    await p.click(cell); await p.click(cell.locator('.arrow'))
    await p.click(p.page.locator('.choices').getByText('陳大文')); await p.click(p.page.locator('.choices').getByText('選好了'))
    await expect.poll(() => cell.locator('.linked').allTextContents()).toEqual(['林小安', '陳大文'])
    // 欄位留在原本的位置。
    expect(await p.page.locator('th[data-field]').evaluateAll((all) => all.map((th) => th.getAttribute('data-field')))).toEqual(['活動名稱', '負責人', '日期'])
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-many2.png` })
  },
  async 查窗口(p) {
    await p.click(p.page.locator('.sidebar').getByText('廠商窗口'))
    await p.page.getByRole('heading', { name: '廠商窗口' }).waitFor()
    // 只能看的人不該看到改不了的東西。
    for (const name of ['＋ 圖表、日曆…', '↶ 復原', '提醒', '＋ 新增欄位']) expect(await p.page.getByText(name).count()).toBe(0)
    await p.fill('搜尋這張表', '林 影印機')
    await p.page.getByText('共 1 筆').waitFor()
    await p.page.locator('mark', { hasText: '影印機' }).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-find.png` })
    await p.click(p.cell(0, 0))
    await p.page.getByText('機身背面的序號').last().waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-found.png` })
    p.answer = await p.page.locator('.panel').innerText()
    // 找不到時要說明，並能一下回到全部。
    await p.page.getByLabel('搜尋這張表').fill('不存在的廠商')
    await p.page.getByRole('button', { name: '清除搜尋' }).click()
    await p.page.getByText('共 230 筆').waitFor()
  },
  async 手機查窗口(p) {
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-phone0.png` })
    await p.click(p.page.locator('.sidebar').getByText('廠商窗口'))
    await p.page.getByRole('heading', { name: '廠商窗口' }).waitFor()
    await p.fill('搜尋這張表', '林 影印機')
    await p.page.getByText('共 1 筆').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-phone1.png` })
    // 不必打開就看得到電話，按了直接撥。
    expect(await p.page.locator('.card a').getAttribute('href')).toBe('tel:0229991234')
    await p.click('示範廠商 188')
    expect(await p.page.locator('.panel a').getAttribute('href')).toBe('tel:0229991234')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-phone2.png` })
    p.answer = await p.page.locator('.panel').innerText()
    // 從別的表也回得到清單。
    await p.page.getByLabel('關閉', { exact: true }).click()
    await p.page.getByRole('button', { name: '所有表格', exact: true }).click()
    await p.page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await p.page.getByRole('heading', { name: '客戶' }).waitFor()
  },
  async 更新名冊(p) {
    // 從左邊的「匯入」進來，也會發現已經有這張表。
    await p.click('＋ 新增表格'); await p.click('匯入 Excel 或 CSV')
    await p.upload('分機表.xlsx', TASKS.find((t) => t.id === '更新名冊')!.files!['分機表.xlsx']!)
    await p.click('放進「分機表」'); await p.click('檢查')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-merge1.png` })
    await p.click('更新原有的資料')
    await p.page.locator('.tallies').getByText('1 只在名單上').waitFor()
    // 只列出不一樣的，看得到原本的內容；不要的可以拿掉。
    const changed = p.page.getByRole('region', { name: '會更新的' })
    expect(await changed.locator('del').allInnerTexts()).toEqual(['102'])
    await p.page.getByRole('region', { name: '會新增的' }).getByRole('checkbox').uncheck()
    await p.page.getByRole('button', { name: '更新表格，跳過 1 筆' }).waitFor()
    await p.page.getByRole('region', { name: '會新增的' }).getByRole('checkbox').check()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-merge2.png` })
    await p.click('更新表格')
    await p.page.getByRole('heading', { name: '分機表', exact: true }).waitFor()
    await p.page.getByText('已更新 1 筆（改了分機 1），新增 1 筆').waitFor()
    // 整批可以復原，再重做回來。
    await p.page.getByRole('button', { name: '↶ 復原' }).click()
    await p.page.getByText('共 4 筆').waitFor()
    await p.page.getByRole('gridcell', { name: '102', exact: true }).waitFor()
    await p.page.getByRole('button', { name: '重做' }).click()
    await p.page.getByText('共 5 筆').waitFor()
  },
  async 擋重複(p) {
    await p.click(p.page.getByRole('columnheader', { name: '名稱' }).getByRole('button')); await p.click('避免重複或撞期')
    await p.page.getByText('有 1 組資料重複').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-unique.png` })
    await p.click('到表格上看這 2 筆')
    await p.page.getByText('共 2 筆').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-unique2.png` })
    await p.click(p.page.getByLabel('選取「日日選物」').nth(1)); await p.click('刪除 1 筆')
    await p.page.getByText('共 1 筆').waitFor()
    await p.click(p.page.getByRole('columnheader', { name: '名稱' }).getByRole('button')); await p.click('避免重複或撞期')
    await p.click('開始擋下')
    await p.page.getByText('已開始檢查：「名稱」不能重複').waitFor()
    // 再登記一次會說明原因；再製時先留白。
    await p.page.getByRole('button', { name: '回到原本的畫面', exact: true }).click()
    await p.page.locator('[data-cell="4-0"]').click(); await typeText(p.page, '山海精機'); await p.page.keyboard.press('Enter')
    await p.page.getByText('「名稱」不能重複，已經有一筆「山海精機」').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-unique3.png` })
    await p.page.getByText('共 4 筆').waitFor()
  },
  async 自動接下一步(p) {
    const shot = async (name: string) => { if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
    await p.click(p.page.locator('.sidebar').getByText('採購申請', { exact: true }))
    await p.click(p.page.getByLabel('表格選項')); await p.click('自動通知、自動新增')
    await p.click(p.page.locator('.automate-when .field-choices').getByText('狀態'))
    await p.click(p.page.locator('.automate-when').getByText('已到貨'))
    await p.click(p.page.getByLabel(/^通知同事/))
    await p.click(p.page.getByLabel(/^在另一張表新增一筆/))
    await p.page.getByText('現在已經有 1 筆是這樣，不會補做').waitFor()
    await shot('automate')
    await p.click('開始自動做')
    await p.page.getByText('已經開始').waitFor()
    await p.click(p.cell(0, 1)); await p.press('Enter')
    await p.click(p.page.locator('.grid').getByText('已到貨', { exact: true }).first())
    await p.page.getByText('自動：在「驗收」新增了 1 筆').waitFor()
    await shot('automated')
  },
  async 擋撞期(p) {
    await p.click(p.page.locator('.sidebar').getByText('會議室預約'))
    const open = async () => { await p.click(p.page.getByLabel('表格選項')); await p.click('避免重複或撞期'); await p.click(p.page.getByLabel(/^重疊的時段/)) }
    await open()
    await p.page.getByText('有 1 筆和別人的時段重疊').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-overlap.png` })
    await p.click('到表格上看這 2 筆')
    await p.page.getByText('共 2 筆').waitFor()
    await p.click(p.page.getByLabel('打開「面試」'))
    await p.fill(p.page.locator('.panel').getByLabel(/開始時間/), '16:00'); await p.fill(p.page.locator('.panel').getByLabel(/結束時間/), '2026-12-29T17:00')
    await p.click('儲存')
    await p.page.locator('.panel').waitFor({ state: 'detached' })
    await p.click('改好了，繼續設定')
    await p.click('開始擋下')
    await p.page.getByText('已開始檢查').waitFor()
    await p.page.getByRole('gridcell', { name: '2026/12/29 17:00' }).first().waitFor()
    // 打開一筆改成撞期的時間，會說和誰衝突。
    await p.page.getByLabel('打開「面試」').click()
    await p.page.locator('.panel').getByLabel(/開始時間/).fill('2026-12-29T15:00')
    await p.page.getByRole('button', { name: '儲存', exact: true }).click()
    await p.page.getByText('時段重疊：「101」從 2026/12/29 14:00 到 15:30 已經有人登記（客戶拜訪）').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-overlap2.png` })
  },
  async 還沒還不能借(p) {
    await p.click(p.page.locator('.sidebar').getByText('設備外借'))
    await p.click(p.page.getByLabel('表格選項')); await p.click('避免重複或撞期'); await p.click(p.page.getByLabel(/^重疊的時段/))
    await p.page.getByText('有 1 筆和別人的時段重疊').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-open.png` })
    await p.click('到表格上看這 2 筆'); await p.page.getByText('共 2 筆').waitFor()
    await p.click(p.page.getByLabel('打開「小美」'))
    await p.fill(p.page.locator('.panel').getByLabel(/歸還日/), '2026-12-10'); await p.click('儲存')
    await p.page.locator('.panel').waitFor({ state: 'detached' })
    await p.click('改好了，繼續設定'); await p.click('開始擋下')
    await p.page.getByText('已開始檢查').waitFor()
    // 同一台還沒還，登記時說是誰借的。
    await p.page.getByRole('button', { name: '＋ 新增一筆' }).click()
    const panel = p.page.locator('.panel')
    await panel.getByLabel(/借用人/).fill('小周'); await panel.getByLabel(/借出日/).fill('2026-12-28')
    await panel.getByLabel(/設備/).first().click(); await p.page.getByText('相機', { exact: true }).last().click()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-open2.png` })
    await panel.getByRole('button', { name: /^(儲存|新增)$/ }).click()
    await p.page.getByText('2026/12/21 登記的那一筆（小陳）還沒填「歸還日」').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-open3.png` })
  },
  async 名單外的設備(p) {
    await p.click(p.page.locator('.sidebar').getByText('設備外借', { exact: true }))
    await p.click('＋ 新增一筆')
    const panel = p.page.locator('.panel'), added = p.page.locator('.new-linked dialog')
    await p.fill(panel.getByLabel(/借用人/), '小周'); await p.fill(panel.getByLabel(/借出日/), '2026-12-28')
    await p.click(panel.getByLabel(/設備/)); await p.type('空拍機')
    await p.click('＋ 把「空拍機」加到「設備清單」，再填「類別」、「存放地點」')
    expect(await added.getByRole('button', { name: '加進去' }).isDisabled()).toBe(true)
    await added.getByLabel('類別').click(); await added.getByText('攝影', { exact: true }).click()
    await p.fill(added.getByLabel('存放地點'), '三樓櫃子')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-linked.png` })
    await p.press('Enter')
    await added.waitFor({ state: 'detached' })
    expect(await panel.getByLabel(/設備/).inputValue()).toBe('空拍機')
    await p.click(panel.getByRole('button', { name: '新增', exact: true }))
    await p.page.getByRole('gridcell', { name: '空拍機' }).waitFor()
    // 在格子裡也一樣；先不加，格子保持原樣。
    const cell = p.page.getByRole('gridcell', { name: '相機' })
    const make = async () => { await cell.dblclick(); await p.type('錄音筆'); await p.page.getByText(/^＋ 把「錄音筆」/).click(); await added.waitFor() }
    await make(); await p.press('Escape'); await added.waitFor({ state: 'detached' }); await p.press('Escape'); await cell.waitFor()
  },
  async 寫法很多種(p) {
    await p.click(p.page.locator('.sidebar').getByText('請購單', { exact: true }))
    await p.click(p.page.getByRole('columnheader', { name: '廠商' }).getByRole('button', { name: '廠商' })); await p.click('改成從另一張表挑選')
    if (await p.page.locator('dialog select').first().inputValue() !== '廠商名單') await p.page.locator('dialog select').first().selectOption('廠商名單')
    await p.click(p.page.getByRole('button', { name: /猜得到是哪一筆，先全部對上/ }))
    const pick = async (value: string, find: string) => { await p.click(p.page.getByLabel(`「${value}」`)); await p.type(find); await p.click(p.page.locator('dialog .choices li').getByText(find, { exact: true })) }
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-same.png` })
    await pick('快修', '快修影印')
    // 分次做：先存好挑過的，欄位還是用打字的。
    await p.click(p.page.getByRole('button', { name: /先存好挑過的 \d+ 個，剩下的下次再弄/ }))
    await p.page.getByText(/先改好 \d+ 種寫法，共 \d+ 筆/).waitFor()
    await p.page.getByRole('gridcell', { name: '水電王' }).waitFor()
    await expect.poll(() => p.page.getByRole('gridcell', { name: '快修影印' }).count()).toBe(3)
    await p.click(p.page.getByRole('columnheader', { name: '廠商' }).getByRole('button', { name: '廠商' })); await p.click('改成從另一張表挑選')
    if (await p.page.locator('dialog select').first().inputValue() !== '廠商名單') await p.page.locator('dialog select').first().selectOption('廠商名單')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-same2.png` })
    await pick('水電王', '明亮水電'); await pick('安心鎖', '安心鎖匙')
    await p.click('改成用挑的')
    await p.page.getByText('以後這一欄從「廠商名單」挑選。新加了 1 筆').waitFor()
  },
  async 先試試看(p) {
    await p.click('＋ 新增表格'); await p.click('貼上資料')
    await p.click('用範例試一次')
    await p.click('建立並放入 5 筆')
    await p.page.getByRole('heading', { name: '範例：設備清單' }).waitFor()
    await p.page.getByText('共 5 筆').waitFor()
  },
  async 第一次進來(p) {
    const shot = async (name: string) => { if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
    await p.page.getByRole('heading', { name: /把手上的清單貼進來/ }).waitFor()
    await shot('welcome')
    await p.click('先試貼一份範例清單'); await p.click(p.page.getByRole('button', { name: /^建立/ }).last())
    await p.page.getByLabel('這張表還能幫你').waitFor()
    await shot('gains')
    await more(p, '「下次保養日」快到時提醒我'); await p.click('開始提醒')
    await p.page.getByText('共 2 筆').waitFor()
    await shot('reminded')
    p.answer = '有 2 台'
  },
  async 用現成的開始(p) {
    const shot = async (name: string) => { if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
    await p.click('沒有清單？挑一個範本')
    await p.click('設備借用與校驗'); await shot('template')
    await p.click('用這個範本')
    await p.page.getByRole('heading', { name: '範本-設備借用' }).waitFor(); await p.page.getByRole('group', { name: '試試看' }).waitFor(); await shot('samples')
    await p.click('換成自己的'); await p.click('清掉範例')
    await p.page.getByText(/清掉了 \d+ 筆範例/).waitFor()
    await p.click(p.page.locator('.sidebar').getByText('設備清單', { exact: true }))
    await p.page.getByRole('heading', { name: '設備清單' }).waitFor()
    await p.click(p.page.getByRole('gridcell', { name: '＋ 在這裡打字新增' })); await p.type('投影機 C'); await p.press('Enter')
    await p.page.getByText('共 1 筆').waitFor()
  },
  async 通知頻道(p) {
    await p.page.locator('[data-guide=todo]').click(); await p.page.locator('.todo-card h4').getByRole('button').first().click()
    await p.click('自動送到 Teams'); await p.click('Teams 給的網址'); await p.press('Control+V')
    await p.choose('幾點送', '9'); if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-teams.png` })
    await p.click('馬上送一則到頻道，之後工作天自動送')
    await p.page.getByText('已經送出第一則').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-teams2.png` })
  },
  async 月初送月報(p) {
    const shot = async (name: string) => { if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('維修月報')
    await shot('delivery-tip')
    await p.click('定時送到 Teams 或 email')
    await p.choose('多久送一次', 'month'); await p.choose('幾點', '9')
    await p.choose('送到 Teams 頻道', 'new'); await p.press('Control+V')
    await p.click('這是哪個頻道'); await p.type('總務')
    await shot('delivery-channel')
    await p.click('先送一則過去，確定收得到')
    await p.page.getByText('頻道裡的每個人都看得到').waitFor()
    await p.page.getByLabel('會送出的內容').getByText(/^上個月（/).first().waitFor()
    await shot('delivery')
    await p.click('每月 1 號早上 9 點自動送')
    await p.page.getByText('每月 1 號早上 9 點自動送出').waitFor()
    await shot('delivery-done')
  },
  async 看得出是最新的(p) {
    await more(p, '讓大家看得出內容是最新的')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-check.png` })
    await p.click('儲存')
    await p.page.getByText(/^✓ .+ 確認過$/).waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-check2.png` })
  },
  async 盤點中先別引用(p) {
    await p.click(p.page.locator('.sidebar').getByText('客戶', { exact: true }))
    await p.click('更多 ⋯'); await p.click('在表上貼告示')
    await p.type('電話核對中，先別使用')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-sign.png` })
    await p.click('貼上告示')
    await p.page.getByRole('status', { name: '「客戶」的告示' }).getByText('電話核對中，先別使用').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-sign2.png` })
  },
  async 請大家確認(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊', { exact: true }))
    await more(p, '請每個人確認自己的資料')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-ask.png` })
    await p.click('開始請大家確認'); await p.click('複製確認連結，貼到群組')
    await p.page.getByText('0 位已經回覆，共 3 位').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-ask2.png` })
    p.answer = '3 位'
  },
  async 確認自己的資料(p) {
    // 打開就是自己的那幾筆，不用在整份名冊裡找。
    await p.page.locator('dialog').waitFor()
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-mine.png` })
    await p.click('有要改的'); await p.fill(p.page.locator('dialog').getByLabel('分機', { exact: true }), '188')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-mine2.png` })
    await p.click('送出')
    await p.page.getByText('你回報了「分機改成 188」，等 me 修改').waitFor()
  },
  async 一次邀請一群人(p) {
    await p.click(p.page.locator('.sidebar').getByText('同仁名冊', { exact: true }))
    await more(p, '請每個人確認自己的資料'); await p.click('開始請大家確認'); await p.click('一次邀請這 3 位，只給看這張表')
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-many.png` })
    await p.click('邀請 3 位'); await p.click('複製 3 個人的連結')
    expect((await p.page.evaluate(() => navigator.clipboard.readText())).split('\n')).toHaveLength(3)
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-many2.png` })
    // 打開自己的連結，設好密碼就看到要確認的那一筆。
    const [who, url] = (await p.page.evaluate(() => navigator.clipboard.readText())).split('\n')[0]!.split('\t')
    const other = await p.page.context().browser()!.newContext(), theirs = await other.newPage()
    try {
      theirs.setDefaultTimeout(5000)
      await theirs.goto(url!); await theirs.getByLabel(/密碼/).fill('long-enough-pw'); await theirs.getByRole('button', { name: '完成並登入' }).click()
      await theirs.locator('dialog[open]').getByRole('button', { name: /都對/ }).waitFor(); expect(who).toContain('@')
    } finally { await other.close() }
    // 傳完連結，接著回到確認畫面，不用自己找。
    await p.click('傳好了，看誰回覆了'); await p.page.getByText('0 位已經回覆').waitFor()
    // 打開連結設好密碼的那位，才需要貼群組的連結；其他人用自己的。
    expect(await p.page.getByText('（還沒打開他的連結）').count()).toBe(2)
  },
  async 說出不好用的地方(p) {
    await p.click(p.page.getByRole('button', { name: /你的帳號與設定/ })); await p.click('給意見'); await p.type('希望能寄信通知');  await p.click('送出')
    await p.page.getByText('收到了，謝謝').waitFor()
  },
  async 回覆同事的意見(p) {
    await p.click('首頁'); await p.click(p.page.getByText('有 2 則意見還沒回覆'))
    await p.click(p.page.getByRole('checkbox', { name: /寄信通知/ })); await p.click(p.page.getByLabel('回覆這 1 則')); await p.type('下個月會加上'); await p.click(p.page.getByRole('button', { name: '回覆「會改」' }))
    await p.page.getByText('已回覆 1 則').waitFor()
    await p.click(p.page.getByRole('checkbox', { name: /紫色/ })); await p.click(p.page.getByLabel('回覆這 1 則')); await p.type('可以在「顯示方式」自己換'); await p.click(p.page.getByRole('button', { name: '回覆「這次不改」' }))
    await p.page.getByText('都回覆了').waitFor()
  },
  async 找誰更正(p) {
    await p.click(p.cell(0, 0))
    p.answer = (await p.page.locator('.panel footer').textContent())!
  },
  async 回看當時是哪一版(p) {
    await p.click(p.page.locator('.sidebar').getByText('韌體版本', { exact: true }))
    await p.click('更多 ⋯'); await p.click('回看某一天的樣子'); await p.click('一週前')
    const row = p.page.locator('.past-scroll tr').filter({ hasText: '控制器 A' })
    await expect.poll(() => row.first().locator('.was').innerText()).toBe('1.1.0')
    p.answer = `控制器 A 是 ${await row.first().locator('.was').innerText()}`
    if (process.env.SHOT) await p.page.screenshot({ path: `${process.env.SHOT}-past.png` })
    await p.click('後來刪除的 1')
    await p.page.locator('.past-scroll').getByText('讀卡機 E').waitFor()
    p.answer += `；${await p.page.locator('.past-scroll tbody tr').innerText()}`
    if (process.env.SHOT) {
      await p.page.getByRole('button', { name: '那天的整張表 5' }).click()
      await p.page.locator('.past-scroll').getByText('控制器 B').waitFor()
      await p.page.screenshot({ path: `${process.env.SHOT}-past-all.png` })
    }
  },
  async 自己找答案(p) {
    await p.click(p.page.locator('.sidebar .help-button'))
    await p.click('改錯了、刪錯了')
    p.answer = (await p.page.locator('.help details[open]').textContent())!
  },
  async 用問的找型號(p) {
    await p.click('問問看'); await p.type('27 吋以上、可以掛在牆上、醫療用的有哪些'); await p.press('Enter')
    await p.click(p.page.getByRole('button', { name: '「掛在牆上」是指「是否可壁掛：是」嗎？' }))
    await p.page.getByRole('heading', { name: '找到 2 筆' }).waitFor()
    p.answer = await p.page.locator('.ask-body ul').innerText()
  },
  async 用問的要數字(p) {
    await p.click('問問看'); await p.type('每個客戶的專案預算加起來各是多少'); await p.press('Enter')
    await p.page.getByRole('heading', { name: '每個客戶的預算合計' }).waitFor()
    p.answer = await p.page.locator('.ask-figure').innerText()
  },
  async 問了沒有的條件(p) {
    await p.click('問問看'); await p.type('OLED 面板、支援觸控的螢幕'); await p.press('Enter')
    await p.page.getByRole('heading', { name: '符合其他條件的有 1 筆' }).waitFor()
    p.answer = await p.page.locator('.ask-body').innerText()
  },
}

let browser: Browser
// CI 的機器第一次啟動 Chrome 可能超過預設的 10 秒。
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('AI 改資料一筆也先等確認；等確認的在表格上方與「要處理的」都看得到', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const { token } = await world.call('POST', '/my-keys', { name: '我的助理', tables: ['客戶', '專案'], write: true, create: true, days: 30 })
  const page = await world.open(browser)
  const add = (n: number, name: string) => world.call('POST', '/tables/客戶/rows', { rows: Array.from({ length: n }, (_, i) => ({ values: [{ field: '名稱', value: `${name} ${i + 1}` }] })) }, token)
  try {
    page.setDefaultTimeout(12_000)
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.getByText('共 4 筆').waitFor()
    // 只有兩筆也先等本人看過，還沒有寫進去。
    await add(2, '新的')
    await page.locator('.tip').getByText('等你確認：「我的助理」想在「客戶」新增 2 筆').waitFor()
    await page.getByText('共 4 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ai-live.png` })
    await page.locator('.tip').getByRole('button', { name: '看過再決定' }).click()
    await page.getByRole('button', { name: '2 筆都對' }).click()
    await page.getByText('新增了 2 筆').waitFor()
    await page.getByText('共 6 筆').waitFor()
    await add(21, '很多')
    await page.locator('.tip').getByText('等你確認：「我的助理」想在「客戶」新增 21 筆').waitFor()
    await page.getByRole('button', { name: '要處理的' }).click()
    await page.locator('.todo-line').getByText('等你確認：「我的助理」想在「客戶」新增 21 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ai-todo.png` })
    await page.locator('.todo-line').getByRole('button', { name: '看過再決定' }).click()
    await page.getByRole('button', { name: '21 筆都對' }).click()
    await page.getByText('新增了 21 筆').waitFor()
    await page.getByText('共 27 筆').waitFor()
    // 「最近改了什麼」把同一次新增的放在一起，點名稱就打開那一筆。
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('最近改了什麼', { exact: true }).click()
    const added = page.locator('.recent li').filter({ hasText: '新增了 23 筆' })
    await added.getByText('透過「我的助理」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ai-recent.png` })
    await added.getByRole('button', { name: '列出全部' }).click()
    await added.getByRole('link', { name: '很多 7', exact: true }).click()
    await page.locator('.panel').getByText('很多 7').first().waitFor()
    await page.locator('.panel').getByRole('button', { name: '關閉' }).first().click()
    await world.call('POST', '/tables', { name: 'AI 建的表', fields: [{ name: '項目', kind: 'text' }] }, token)
    await page.locator('.sidebar').getByText('AI 建的表', { exact: true }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('AI 查過的可疑資料：建議出現在同一項下面，照改、標成對的、問題一起複製；看錯編號會提醒', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await DOUBTS.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(8000)
    await page.getByRole('button', { name: '要處理的' }).click()
    await page.getByText(/14 項可能有錯/).waitFor()
    // 畫面開著時才送來的，也會自己出現。
    await DOUBTS.assistant!('查一下可能有錯的', world.call)
    await page.getByText('「我的助理」查過其中 14 項').waitFor({ timeout: 12_000 })
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ai-doubts.png`, fullPage: true })
    const item = (code: string) => page.locator('.todo-card li', { hasText: code })
    await item('EQ-00018').getByRole('button', { name: '改成「4,240」' }).click()
    await page.getByText('「單價」已改成「4,240」').waitFor()
    await item('EQ-00051').getByText('可能是它猜的').waitFor()
    await item('EQ-00086').getByText('依據寫的是「EQ-00087」，不是這一筆').waitFor()
    await item('EQ-00048').getByRole('button', { name: '對，這樣沒有錯' }).click()
    await page.locator('.todo-twin', { hasText: '筆電' }).getByRole('button', { name: '改成「EQ-00121」' }).click()
    await page.getByText('「編號」已改成「EQ-00121」').waitFor()
    await page.getByRole('button', { name: '它說要問人的 2 項加進清單' }).click()
    await page.getByRole('button', { name: '複製這份清單' }).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('請問採購，這台的保固到哪一天？')
    const { rows } = await world.pool.query('select 編號, 單價::int as p from 資產 where id in (18, 48, 51, 120, 121) order by id')
    expect(rows.map((r) => [r.編號, r.p])).toEqual([['EQ-00018', 4240], ['EQ-00048', 88000], ['EQ-00051', 42200], ['EQ-00120', expect.any(Number)], ['EQ-00121', expect.any(Number)]])
  } finally {
    await page.context().close()
    await world.close()
  }
})

for (const task of TASKS) {
  test(task.id, { timeout: 30_000 }, async () => {
    const world = await newWorld()
    await task.before?.(world.call, world.pool, world.colleague)
    const page = await world.open(browser, task)
    try {
      page.setDefaultTimeout(5000)
      if (task.clipboard) await page.evaluate((t) => navigator.clipboard.writeText(t), task.clipboard)
      const person = new Person(page)
      await PATHS[task.id]!(person)
      await expect.poll(() => task.check(world.pool, person), { timeout: 3000 }).toBeNull()
      console.log(`${task.id}：${person.steps} 步（上限 ${task.limit}）`)
      expect.soft(person.steps).toBeLessThanOrEqual(task.limit)
    } catch (e) {
      await page.screenshot({ path: `/tmp/tabloom-ux-${task.id}.png` })
      throw e
    } finally {
      await page.context().close()
      await world.close()
    }
  })
}

test('替一筆新增相關的資料後，上面的統計跟著變；第二個統計欄位的名稱跟著內容換', { timeout: 30_000 }, async () => {
  const task = TASKS.find((t) => t.id === '數借用次數')!
  const world = await newWorld()
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const count = async (total?: string) => {
      await page.getByRole('button', { name: '＋ 新增欄位' }).click()
      await page.getByLabel('類型').selectOption('統計「借用紀錄」（有幾筆、合計多少、最晚哪一天）')
      if (total) await page.getByLabel('統計什麼').selectOption(total)
      await page.locator('dialog .primary').click()
    }
    await page.locator('.sidebar').getByText('設備', { exact: true }).click()
    await count()
    await page.getByRole('columnheader', { name: '借用紀錄筆數' }).waitFor()
    await count('借出日期：最晚')
    await page.getByRole('columnheader', { name: '最晚的借出日期' }).waitFor()
    await page.getByRole('gridcell', { name: '2026/12/15' }).waitFor()

    await page.getByRole('gridcell').getByText('打開').or(page.getByRole('button', { name: '打開' })).first().click()
    const panel = page.locator('.panel')
    const total = panel.locator('.record-field', { hasText: '借用紀錄筆數' }).locator('output')
    const was = Number(await total.innerText())
    await panel.getByText('＋ 新增一筆').click()
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await expect.poll(async () => Number(await total.innerText())).toBe(was + 1)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機上的卡片能修改、新增、分組與多加欄位', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    const card = (name: string) => page.locator('.card', { hasText: name })
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await card('山海精機').click()
    await page.locator('.panel').getByLabel('聯絡人').fill('王小姐')
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await card('山海精機').getByText('王小姐').waitFor()
    await page.getByRole('button', { name: '＋ 新增一筆' }).click()
    await page.locator('.panel').getByLabel('名稱').fill('新的客戶')
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await page.getByText(/已新增「/).waitFor()
    await card('新的客戶').waitFor()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.keyboard.type('備註')
    await page.locator('dialog .primary').click()
    await page.getByText('欄位已經加好').waitFor()
    await page.getByRole('button', { name: /^排序、|其他工具/ }).click()
    await page.getByRole('button', { name: '分組', exact: true }).click()
    expect(await page.locator('.popover').evaluate((e) => e.getBoundingClientRect().right <= innerWidth)).toBe(true)
    await page.locator('.field-choices').getByText('產業').click()
    await page.keyboard.press('Escape')
    const group = page.locator('.card-group', { hasText: '製造' }).getByRole('button')
    await group.waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-cards.png` })
    await group.click()
    await card('山海精機').waitFor({ state: 'detached' })
    // 要調整欄位時可以改看表格，重新打開也記得。挑好分組後工具自己收起來了，再打開。
    await page.getByRole('button', { name: /^排序、|其他工具/ }).click()
    await page.getByRole('button', { name: '改看表格' }).click()
    await page.getByRole('grid').waitFor()
    await page.reload()
    await page.getByRole('grid').waitFor()
    await page.getByRole('button', { name: '改看卡片' }).click()
    await page.locator('.cards').waitFor()
  } catch (e) {
    await page.screenshot({ path: '/tmp/tabloom-ux-cards.png' })
    throw e
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('像 Excel 一樣的快捷鍵：往下填滿、選到底、改數字時整個換掉', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    const cell = (r: number, c: number) => page.locator(`[data-cell="${r}-${c}"]`)
    await page.locator('th[data-field="預算"]').waitFor()
    const column = (await page.locator('thead th[data-field]').allInnerTexts()).findIndex((t) => t.includes('預算'))
    await cell(0, column).dblclick()
    await page.keyboard.type('12')
    await page.keyboard.press('Enter')
    await expect.poll(() => cell(0, column).innerText()).toBe('12')
    await cell(0, column).click()
    await page.keyboard.press('Control+Shift+ArrowDown')
    await page.keyboard.press('Control+d')
    await page.getByText('修改了 5 筆').waitFor()
    await expect.poll(() => cell(5, column).innerText()).toBe('12')
    // 直接打字會從第一個字開始換掉。
    await cell(1, column).click()
    await page.keyboard.type('345')
    await page.keyboard.press('Enter')
    await expect.poll(() => cell(1, column).innerText()).toBe('345')
    await page.keyboard.press('Control+z')
    // 空白的那一列不受影響。
    expect(await page.getByText('共 6 筆').count()).toBe(1)
    await page.keyboard.press('Control+z')
    await expect.poll(() => cell(5, column).innerText()).not.toBe('12')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('網路慢時連著改：打完字馬上往下填滿，復原先還原填滿，不會跳到更早的那一步', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    const cell = (r: number, c: number) => page.locator(`[data-cell="${r}-${c}"]`)
    await page.locator('th[data-field="預算"]').waitFor()
    const column = (await page.locator('thead th[data-field]').allInnerTexts()).findIndex((t) => t.includes('預算'))
    const before = await cell(5, column).innerText()
    // 只有打字的那一次特別慢，後面填滿的如果不等，就會比它先存好。
    let slow = 0
    await page.route('**/changes', async (route) => {
      if (!slow++) await new Promise((done) => setTimeout(done, 1500))
      await route.continue()
    })
    await cell(0, column).dblclick()
    await page.keyboard.type('12')
    await page.keyboard.press('Enter')
    await expect.poll(() => cell(0, column).innerText()).toBe('12')
    await cell(0, column).click()
    await page.keyboard.press('Control+Shift+ArrowDown')
    await page.keyboard.press('Control+d')
    await page.getByText('修改了 5 筆').waitFor()
    expect(slow).toBe(1)
    await page.keyboard.press('Control+z')
    await expect.poll(() => cell(5, column).innerText()).toBe(before)
    expect(await cell(0, column).innerText()).toBe('12')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('在表格上直接貼上沒有標題的清單：帶到比對畫面，並照順序對好每一欄', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.locator('.grid').waitFor()
    await page.evaluate((t) => navigator.clipboard.writeText(t), '北風物流\t零售\t周小姐\n晨光牙醫\t醫療\t許先生')
    await page.keyboard.press('Control+v')
    await page.getByText('3 欄已對好').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-headless.png` })
    await page.getByRole('button', { name: '新增 2 筆' }).click()
    await page.getByRole('gridcell', { name: '周小姐' }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

/** 每個月同一份檔案，從選檔案一路到比對。 */
const monthly = (page: Page) => {
  const press = (name: string | RegExp) => page.getByRole('button', { name }).first().click()
  return {
    press,
    pick: async (name: string, rows: (string | number)[][]) => {
      await press('＋ 新增表格'); await press('匯入 Excel 或 CSV')
      await page.locator('dialog input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(xlsx([{ name: '工作表1', rows: rows.map((r) => line(...r)).join('') }])) })
    },
    compare: async () => { await press(/^檢查$/); await press('更新原有的資料'); await page.getByRole('button', { name: /^更新表格/ }).waitFor() },
    undo: async () => {
      await press('表格選項')
      await page.getByText('最近改了什麼', { exact: true }).click()
      await press('整批改回'); await press('確定整批改回')
      await page.getByText(/^已.*改回原本的內容/).first().waitFor()
    },
  }
}

test('同一份檔案連續更新三個月：欄位改名換位置、多一欄、有人同時在改，每一步資料都對', { timeout: 60_000 }, async () => {
  const world = await newWorld({ demo: false })
  const page = await world.open(browser)
  const { press, pick, compare, undo } = monthly(page)
  const read = async () => (await world.pool.query(`select "料號" as k, "庫存"::int as n, "盤點日期"::text as d, to_jsonb(t) ->> '備註' as m from "庫存表" t order by 1`)).rows.map((r) => [r.k, r.n, r.d, r.m])
  try {
    page.setDefaultTimeout(8000)
    await pick('2026年10月庫存表.xlsx', [['2026年10月 庫存表', '', '', '', ''], ['料號', '品名', '供應商', '庫存', '盤點日期'], ...['00101', '00102', '00103', '00104'].map((k, i) => [k, `品名${'甲乙丙丁'[i]}`, '大成五金', 10 + i, `2026/10/0${i + 1}`]), ['合計', '', '', 46, '']])
    // 名稱不寫月份，下個月才放得進同一張。
    await expect.poll(() => page.getByLabel('表格名稱').inputValue()).toBe('庫存表')
    await press(/^檢查$/); await press('匯入 4 筆')
    await page.getByRole('gridcell', { name: '品名丁' }).waitFor()
    const first = await read()
    expect(first).toEqual([['00101', 10, '2026-10-01', null], ['00102', 11, '2026-10-02', null], ['00103', 12, '2026-10-03', null], ['00104', 13, '2026-10-04', null]])

    // 第二個月：名稱與順序都變了，日期改寫民國年，少一筆、多一筆、多一欄，其中一筆貼了兩次。檔名也不同，仍然認得出來。
    const second = [['盤點日', '料件編號', '名稱', '廠商', '現有數量', '備註'], ['115/11/1', '00101', '品名甲', '大成五金', 20, ''], ['115/11/2', '00102', '品名乙', '大成五金', 11, '外箱破損'], ['115/11/3', '00103', '品名丙', '大成五金', 12, ''], ['115/11/3', '00103', '品名丙', '大成五金', 12, ''], ['115/11/9', '00200', '品名戊', '永豐電料', 50, '']]
    await pick('倉庫盤點 11 月.xlsx', second)
    await page.getByText('已經有「庫存表」').waitFor()
    await press('放進「庫存表」')
    await press('在「庫存表」加上「備註」')
    await compare()
    await page.getByText('哪些不會動').click(); await page.getByText('只算一次').waitFor()
    // 新舊內容用同樣的寫法。
    await page.getByText('2026/11/02').waitFor()
    await press(/^更新表格/)
    await page.getByText('已更新 3 筆').waitFor()
    const next = [['00101', 20, '2026-11-01', null], ['00102', 11, '2026-11-02', '外箱破損'], ['00103', 12, '2026-11-03', null], ['00104', 13, '2026-10-04', null], ['00200', 50, '2026-11-09', null]]
    expect(await read()).toEqual(next)

    // 第三個月：比對之後，同事改了一筆、刪了一筆、先加了一筆。
    await pick('2026年12月庫存表.xlsx', [['料號', '品名', '供應商', '庫存', '盤點日期'], ['00101', '品名甲', '大成五金', 30, '2026/12/1'], ['00102', '品名乙', '大成五金', 31, '2026/12/2'], ['00103', '品名丙', '大成五金', 32, '2026/12/3'], ['00300', '品名己', '大成五金', 60, '2026/12/4']])
    await press('放進「庫存表」')
    await compare()
    const id = async (k: string) => (await world.pool.query('select id::text from "庫存表" where "料號" = $1', [k])).rows[0].id
    await world.call('POST', '/tables/庫存表/changes', { update: [{ id: await id('00101'), values: { 庫存: '777' } }], remove: [await id('00102')] })
    await world.call('POST', '/tables/庫存表/rows', { values: { 料號: '00300', 品名: '品名己', 庫存: '42' } })
    const meanwhile = await read()
    await press(/^更新表格/)
    await page.getByText('有 3 筆被別人改了，所以還沒有寫入：「00101」、「00102」、「00300」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-moved.png` })
    expect(await read()).toEqual(meanwhile)
    // 看過之後，同事改的那一筆不要動。
    await page.getByLabel('放進「品名甲」').uncheck()
    await press(/^更新表格/)
    await page.getByText('已更新 2 筆').waitFor()
    expect(await read()).toEqual([['00101', 777, '2026-11-01', null], ['00102', 31, '2026-12-02', null], ['00103', 32, '2026-12-03', null], ['00104', 13, '2026-10-04', null], ['00200', 50, '2026-11-09', null], ['00300', 60, '2026-12-04', null]])
    await undo()
    expect(await read()).toEqual(meanwhile)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('每月一欄的表用新的檔案更新：多出來的月份也存進明細，改回後兩邊都一樣', { timeout: 60_000 }, async () => {
  const world = await newWorld({ demo: false })
  const page = await world.open(browser)
  const { press, pick, compare, undo } = monthly(page)
  const cells = async () => (await world.pool.query(`select p."部門" || ' ' || to_char(d."月份", 'FMMM') || ' ' || d."金額" as x from "部門費用明細" d join "部門費用" p on p.id = d."部門" order by 1`)).rows.map((r) => r.x)
  try {
    page.setDefaultTimeout(8000)
    await pick('2026-10 部門費用.xlsx', [['部門', '1月', '2月', '3月'], ['業務部', 1, 2, 3], ['研發部', 4, 5, 6]])
    await press(/^檢查$/); await press('匯入 2 筆')
    await page.locator('.advice .primary').click()
    await page.getByRole('button', { name: '就這樣改' }).click()
    await page.getByText('改好了').waitFor()
    const start = await cells()
    expect(start).toEqual(['業務部 1 1', '業務部 2 2', '業務部 3 3', '研發部 1 4', '研發部 2 5', '研發部 3 6'])
    await pick('2026-11 部門費用.xlsx', [['部門', '4月', '3月', '2月', '1月'], ['業務部', 7, 3, 2, 9], ['研發部', 8, 6, 5, 4]])
    await press('放進「部門費用」')
    await press('在「部門費用」加上「4月」')
    await compare()
    await press(/^更新表格/)
    await page.getByText('已更新 2 筆').waitFor()
    expect(await cells()).toEqual(['業務部 1 9', '業務部 2 2', '業務部 3 3', '業務部 4 7', '研發部 1 4', '研發部 2 5', '研發部 3 6', '研發部 4 8'])
    await undo()
    expect(await cells()).toEqual(start)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('匯入錯檔案時，從「最近改了什麼」整批改回；重複的一次全部列出來', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '料件', fields: [{ name: '料號', kind: 'text' }, { name: '品名', kind: 'text' }, { name: '庫存', kind: 'number' }] })
  for (const [料號, 品名, 庫存] of [['A-1', '螺絲', '10'], ['A-2', '螺帽', '20']]) await world.call('POST', '/tables/料件/rows', { values: { 料號, 品名, 庫存 } })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('料件', { exact: true }).click()
    await page.getByRole('gridcell', { name: '螺帽' }).waitFor()
    const upload = async (text: string) => {
      await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '匯入 Excel 或 CSV' }).click()
      await page.locator('dialog input[type=file]').setInputFiles({ name: '盤點.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
      await page.getByRole('button', { name: '放進「料件」' }).click()
      await page.getByRole('button', { name: '檢查', exact: true }).click()
      await page.getByRole('button', { name: '更新原有的資料' }).click()
    }
    await upload('料號,品名,庫存\nA-1,螺絲,1\nA-2,螺帽,2\na-1,螺絲,3\nB-1,墊片,4\nA-2,螺帽,5\n')
    await page.getByText('「A-1」：第 1、3 筆').waitFor()
    await page.getByText('「A-2」：第 2、5 筆').waitFor()
    // 不必自己往下捲，就看得到列出來的內容。
    await expect.poll(() => page.locator('dialog p.error').evaluate((e) => e.getBoundingClientRect().bottom <= document.querySelector('dialog .actions')!.getBoundingClientRect().top)).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-twice.png` })
    await page.getByRole('button', { name: '取消' }).click()

    await upload('料號,品名,庫存\nA-1,螺絲,999\nA-2,螺帽,888\nB-1,墊片,4\nB-2,彈簧,5\n')
    await page.getByRole('button', { name: '更新表格' }).click()
    await page.getByRole('gridcell', { name: '彈簧' }).waitFor()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('最近改了什麼', { exact: true }).click()
    await page.getByText('匯入「盤點.csv」').waitFor()
    await page.getByText('看改了哪些').click()
    await page.getByText('999').last().waitFor()
    await page.getByRole('button', { name: '整批改回', exact: true }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-batch.png` })
    await page.getByRole('button', { name: '確定整批改回' }).click()
    await page.getByText('已刪除匯入的 2 筆，把 2 筆改回原本的內容').waitFor()
    await expect.poll(async () => (await world.pool.query('select 庫存::text as n from 料件 order by 料號')).rows.map((r) => r.n)).toEqual(['10', '20'])
    // 改錯了也能復原。
    await page.getByRole('button', { name: '復原', exact: true }).first().click()
    await expect.poll(async () => (await world.pool.query('select 庫存::text as n from 料件 order by 料號')).rows.map((r) => r.n)).toEqual(['999', '888', '4', '5'])
    // 後來有人改過的那一格留著，說得出是哪一筆的哪一格。
    await world.pool.query(`update 料件 set 庫存 = 777 where 料號 = 'A-2'`)
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('最近改了什麼', { exact: true }).click()
    await page.getByRole('button', { name: '整批改回', exact: true }).click()
    await page.getByRole('button', { name: '確定整批改回' }).click()
    await page.getByText('把 1 筆改回原本的內容。「A-2 螺帽」的「庫存」後來又改過，留著沒動').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('更新到別人的那一筆以前先問：編號被別人用過、同名的另一個人；Excel 去掉的 0 會補回來', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '名冊', fields: [{ name: '工號', kind: 'text' }, { name: '姓名', kind: 'text' }, { name: '手機', kind: 'text' }, { name: 'Email', kind: 'text' }] })
  for (const [工號, 姓名, 手機, Email] of [['00101', '王小明', '0912-000-101', 'ming@example.com'], ['00102', '李大華', '0912-000-102', 'hua@example.com'], ['00203', '張美玲', '0912-000-203', 'ling@example.com']]) await world.call('POST', '/tables/名冊/rows', { values: { 工號, 姓名, 手機, Email } })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('名冊', { exact: true }).click()
    await page.getByRole('gridcell', { name: '王小明' }).waitFor()
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '匯入 Excel 或 CSV' }).click()
    await page.locator('dialog input[type=file]').setInputFiles({ name: 'new.csv', mimeType: 'text/csv', buffer: Buffer.from('工號,姓名,手機,Email\n101,王小明,0912-000-999,ming@example.com\n102,林志成,0933-111-222,lin@example.com\n') })
    await page.getByRole('button', { name: '放進「名冊」' }).click()
    await page.getByText('「101」補成「00101」').waitFor()
    await page.getByRole('button', { name: '檢查', exact: true }).click()
    await page.getByRole('button', { name: '更新原有的資料' }).click()
    await page.getByText('有 1 筆的「工號」一樣，內容卻不像同一筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-unlike.png` })
    // 沒有打勾的那一筆不更新。
    await page.getByRole('button', { name: '更新表格，跳過 1 筆' }).click()
    await page.getByRole('gridcell', { name: '0912-000-999' }).waitFor()
    expect(await page.getByRole('gridcell', { name: '李大華' }).count()).toBe(1)

    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill('姓名\t手機\tEmail\n王小明\t0922-555-777\txm@example.org\n李大華\t0922-555-888\tdh@example.org')
    await page.getByText('還有 2 筆要你決定').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-named.png` })
    await page.getByRole('button', { name: '都不同，另外新增' }).click()
    await page.getByRole('button', { name: '新增 2 筆' }).click()
    await page.getByRole('gridcell', { name: 'xm@example.org' }).waitFor()
    expect(await page.getByRole('gridcell', { name: '王小明' }).count()).toBe(2)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('問問看：看得出資料多久沒確認，拿掉條件、看一筆再回來、帶著條件打開表格', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await TASKS.find((t) => t.id === '用問的找型號')!.before!(world.call, world.pool)
  const page = await world.open(browser, { as: 'view' })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '問問看', exact: true }).click()
    await page.getByLabel('想問什麼').fill('OLED 的醫療螢幕')
    await page.keyboard.press('Enter')
    await page.getByText('沒有完全符合的資料').waitFor()
    await page.getByRole('button', { name: /^不管「面板 是 OLED」：3 筆/ }).click()
    await page.getByRole('heading', { name: '找到 3 筆' }).waitFor()
    // 只有半年前確認過的那一筆要提醒，並說出要問誰。
    expect(await page.locator('.ask-old').allTextContents()).toEqual(['已經 210 天沒有確認，回覆前先問「示範 PM 乙」。'])
    await page.getByRole('button', { name: 'DEMO-2703' }).click()
    await page.locator('.panel').getByText('示範 PM 乙').waitFor()
    await page.getByRole('button', { name: '問問看', exact: true }).click()
    await page.getByRole('heading', { name: '找到 3 筆' }).waitFor()
    await page.getByRole('button', { name: '在表格裡看' }).click()
    await page.getByRole('heading', { name: '螢幕選型表' }).waitFor()
    await page.getByText('共 3 筆').waitFor()
  } catch (e) {
    await page.screenshot({ path: '/tmp/tabloom-ux-ask.png' })
    throw e
  } finally {
    await page.context().close()
    await world.close()
  }
})

// 說明寫了什麼，畫面上就要找得到；改了按鈕而忘了改說明時會在這裡失敗。
for (const as of ['view', 'edit', undefined] as const) {
  for (const phone of [false, true]) {
    test(`說明指得到畫面上的按鈕：${as ?? '管理者'}${phone ? '，手機' : ''}`, { timeout: 60_000 }, async () => {
      const world = await newWorld()
      const page = await world.open(browser, { as, phone })
      try {
        page.setDefaultTimeout(5000)
        const show = async () => {
          if (await page.locator('.help-more').isVisible()) await page.locator('.help-more').click()
          else if (!(await page.locator('.help').isVisible())) await page.locator('.help-button:visible').last().click()
        }
        await show()
        const guides = page.locator('.help details:not(.help-chapters)')
        const n = await guides.count()
        expect(n).toBeGreaterThan(4)
        // 手機上左邊沒有選單，也沒有鍵盤可以按。
        if (phone) expect((await guides.allTextContents()).filter((t) => /左邊|左側|左下角|Ctrl|旁的「⋯」，選「[^表]/.test(t))).toEqual([])
        for (let i = 0; i < n; i++) {
          await show()
          const guide = guides.nth(i)
          if (!(await guide.evaluate((d: HTMLDetailsElement) => d.open))) await guide.locator('summary').click()
          const title = await guide.locator('summary').textContent()
          if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-help-${as ?? 'owner'}${phone ? '-phone' : ''}-${i}.png` })
          const button = guide.locator('button:not(.why)')
          if (!(await button.count())) continue
          const pointing = (await button.textContent()) === '在畫面上指給我看'
          await button.click()
          if (pointing) {
            const target = page.locator('[data-pointed]')
            await target.waitFor()
            await expect.poll(() => target.evaluate((t) => { const r = t.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0 && r.left < innerWidth && r.bottom <= innerHeight + 1 }), { message: title! }).toBe(true)
            // 指給人看之後，步驟還留在畫面上。
            expect(await guide.locator('li').first().isVisible()).toBe(true)
            if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-point-${as ?? 'owner'}${phone ? '-phone' : ''}-${i}.png` })
          } else {
            const opened = page.locator('dialog[open], .paste, .relations, .ask:not([hidden]), .find:not(.home), .todo, .platform, .skills')
            await opened.first().waitFor()
            // 找所有表格是一整頁，沒有要關的東西；畫面上的字換了就是打開了。
            if (await page.locator('.find:not(.home), .todo, .skills').count()) { await page.goBack(); await opened.first().waitFor({ state: 'detached' }); continue }
            if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape')
            else await page.getByRole('button', { name: /^(取消|關閉|關閉問問看)$/ }).click()
            await opened.first().waitFor({ state: 'detached' })
          }
        }
      } catch (e) {
        await page.screenshot({ path: `/tmp/tabloom-ux-help-${as ?? 'owner'}${phone ? '-phone' : ''}.png` })
        throw e
      } finally {
        await page.context().close()
        await world.close()
      }
    })
  }
}

test('問問看：比較兩邊、看是哪幾筆算出來的、一個數字、說明沒有拿來查的話', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '問問看' }).click()
    const ask = async (text: string) => { await page.getByLabel('想問什麼').fill(text); await page.keyboard.press('Enter') }
    await ask('產線看板和會員系統更新哪個預算比較高，差多少')
    await page.getByRole('heading', { name: '「產線看板」比較高，差 160,000' }).waitFor()
    await ask('主管在催，還沒完成的工作總共多少工時')
    await page.getByRole('heading', { name: '93', exact: true }).waitFor()
    await page.getByText('看是哪 6 筆算出來的').click()
    await page.getByRole('heading', { name: '串接機台資料' }).waitFor()
    await ask('哪個專案的工時最多')
    await page.getByRole('heading', { name: '工時合計最多的專案' }).waitFor()
    await page.getByRole('row', { name: '產線看板 62 3' }).waitFor()
    // 手機上不能左右捲動。
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally { await page.context().close(); await world.close() }
})

test('問問看：預算和實際支出一起問，兩個數字和差多少都看得到，手機也放得下', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const rows = [['9 月總務部', '2026-09-01', '總務部', '32000', '30500'], ['9 月資訊部', '2026-09-01', '資訊部', '82000', '87200'], ['11 月資訊部', '2026-11-01', '資訊部', '86000', '']]
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '部門費用', fields: ['項目', '月份', '部門', '預算', '實際支出'], kinds: ['text', 'date', 'select', 'number', 'number'], rows })
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '問問看' }).click()
    const ask = async (text: string) => { await page.getByLabel('想問什麼').fill(text); await page.keyboard.press('Enter') }
    await ask('每個部門的預算和實際支出各多少')
    await page.getByRole('row', { name: '資訊部 82,000 87,200 5,200' }).waitFor()
    await page.getByText('有 1 筆沒有同時填「預算」和「實際支出」，沒有算進來。').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask-pair.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await ask('哪個部門超出預算最多')
    await page.getByRole('row', { name: '資訊部 5,200 1' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask-over.png` })
    await ask('資訊部的預算用了幾趴')
    await page.getByText('106.34%').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask-rate.png` })
    await ask('每個部門平均一個月花多少')
    await page.getByRole('row', { name: '資訊部 87,200' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask-pace.png` })
  } finally { await page.context().close(); await world.close() }
})

test('問問看：只看得到部分資料的人，沒有符合和合計都說只算看得到的', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { as: 'view' })
  try {
    page.setDefaultTimeout(5000)
    const { members } = await world.call('GET', '/members')
    const { userId } = members.find((m: { email: string }) => m.email === 'reader@example.com')
    await world.call('PUT', `/members/${userId}/limits/專案`, { match: 'all', filters: [{ field: '名稱', op: 'is', value: '產線看板' }] })
    await page.reload()
    await page.getByRole('button', { name: '問問看', exact: true }).click()
    const ask = async (text: string) => { await page.getByLabel('想問什麼').fill(text); await page.keyboard.press('Enter') }
    const note = page.getByText('管理者設定你只看得到部分資料，這裡只用你看得到的回答')
    await ask('所有專案的預算總共多少')
    await page.locator('.ask-number').waitFor()
    await note.waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask-limit.png` })
    await ask('預算超過 9 億的專案')
    await page.getByRole('heading', { name: '沒有符合的資料' }).waitFor()
    await note.waitFor()
    await ask('總共有幾家客戶')
    await page.locator('.ask-number').waitFor()
    expect(await note.count()).toBe(0)
  } finally { await page.context().close(); await world.close() }
})

test('上色只標一格時換標籤的顏色，按錯可以復原；建好圖會說已經存好', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await TASKS.find((t) => t.id === '報廢要醒目')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    // 按右鍵也打得開欄位的選單，和 Excel 一樣。
    await page.getByRole('columnheader', { name: '狀態' }).getByRole('button', { name: '狀態' }).click({ button: 'right' })
    await page.locator('.popover.menu').getByText('上色', { exact: true }).click()
    await page.locator('dialog').getByRole('combobox', { name: '挑選' }).or(page.locator('dialog input[role=combobox]')).first().click()
    await page.locator('.choices').getByText('報廢', { exact: true }).click()
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    const red = page.locator('.grid .chip[data-hue="7"][data-strong]')
    await red.first().waitFor()
    expect(await page.locator('.grid td[data-mark]').count()).toBe(0)
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await red.first().waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.locator('.layouts').getByText('圖表', { exact: true }).click()
    await page.getByRole('button', { name: '建立圖表' }).click()
    await page.getByText(/已經存好，大家都看得到/).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('輪到自己確認時，左邊會提醒，按一下大家就看得到', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await world.call('PUT', '/tables/客戶/check', { every: 90, who: 'me@example.com' })
    await world.pool.query(`update tabloom.checks set at = now() - interval '100 days'`)
    await page.reload()
    await page.locator('[data-guide=todo]').click(); await page.locator('.todo-line').filter({ hasText: '「客戶」該再確認一次' }).getByRole('button').click()
    await page.getByText('可能不是最新的').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-check3.png` })
    await page.getByRole('button', { name: '內容都對' }).click()
    await page.getByText(/^✓ .+ 確認過$/).waitFor()
    await page.locator('[data-guide=todo] .count').waitFor({ state: 'detached' })
  } finally {
    await page.close()
    await world.close()
  }
})

test('同一個分頁換人登入後，不能復原前一個人的修改', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { as: 'edit' })
  try {
    page.setDefaultTimeout(5000)
    const phones = () => world.pool.query('select * from 客戶 order by id').then((r) => JSON.stringify(r.rows))
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    const before = await phones()
    await page.locator('[data-cell="1-2"]').click()
    await page.keyboard.press('Delete')
    await page.getByText('已清除').waitFor()
    await expect.poll(phones).not.toBe(before)
    const after = await phones()
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByRole('button', { name: '登出' }).click()
    await page.getByLabel('Email').fill('me@example.com')
    await page.getByLabel('密碼').fill('ux-password-1')
    await page.getByRole('button', { name: '登入', exact: true }).click()
    await page.locator('.side-foot').getByText('me@example.com').waitFor()
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.locator('[data-cell="1-2"]').click()
    await page.keyboard.press('Control+z')
    // 復原會先送出要求，等畫面靜下來再看資料。
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(300)
    expect(await phones()).toBe(after)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('報告可以放進、拿掉內容，也能放別張表的', { timeout: 60_000 }, async () => {
  const task = TASKS.find((t) => t.id === '做維修月報')!
  const world = await newWorld()
  try {
    await task.before!(world.call, world.pool)
    const p = new Person(await world.open(browser))
    p.page.setDefaultTimeout(5000)
    await p.click(p.page.locator('.sidebar').getByText('維修紀錄', { exact: true }))
    await p.click('＋ 圖表、日曆…'); await p.click(p.page.locator('.layouts').getByText('報告', { exact: true }))
    await p.click('順便畫一張「每月費用」的圖'); await p.click('建立報告')
    await p.click('＋ 放進數字、圖或清單')
    const picker = p.page.locator('.tile-picker'), tiles = p.page.locator('.tile:not(.tile-empty)')
    await expect.poll(() => tiles.count()).toBe(4)
    // 連續按不會互相蓋掉。
    await picker.getByText('還沒修好的：總共幾筆').click()
    await picker.locator('.tile-lists').getByText('專案的全部資料').click()
    await p.choose(picker.getByLabel('哪一張表'), '專案'); await p.click(picker.locator('.tile-new', { has: p.page.getByLabel('哪一張表') }).getByRole('button', { name: '放進來' }))
    await p.click('＋ 寫一段說明'); await p.page.getByLabel('說明', { exact: true }).fill('八月換了冷氣')
    await p.click(picker.getByText('＋ 用「維修紀錄」畫一張新的圖')); await p.click('建立圖表')
    await expect.poll(() => tiles.count()).toBe(8)
    // 建好就有的「各地點」，加上剛畫的這一張。
    await expect.poll(() => p.page.locator('.tile .chart').count()).toBe(2)
    await p.page.waitForTimeout(500)
    await p.page.reload()
    await expect.poll(() => tiles.count()).toBe(8)
    expect(await p.page.getByLabel('說明', { exact: true }).inputValue()).toBe('八月換了冷氣')
    const list = p.page.locator('.tile-list').filter({ hasText: '還沒修好的' })
    await list.getByRole('button', { name: '「還沒修好的」的選項' }).click(); await p.click('挑要列哪些欄位')
    await p.click(p.page.locator('dialog').getByText('地點', { exact: true })); await p.click('儲存')
    await expect.poll(() => list.locator('th').allTextContents()).toEqual(['項目', '狀態', '費用', '報修日'])
    await p.click(p.page.locator('.toast').getByText('復原'))
    await expect.poll(() => list.locator('th').allTextContents()).toEqual(['項目', '地點', '狀態', '費用', '報修日'])
    await p.click(p.page.getByRole('button', { name: '「還沒修好的」的選項' }).first()); await p.click('從這一頁拿掉')
    await expect.poll(() => tiles.count()).toBe(7)
  } finally { await world.close() }
})

test('點過或在橫條上按右鍵，就直接延後那一件', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  try {
    await TASKS.find((t) => t.id === '工期往後延')!.before!(world.call, world.pool)
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('裝修工程', { exact: true }).click()
    await view(page, '工程進度')
    await page.getByRole('button', { name: /^搬遷，/ }).click({ button: 'right' })
    await expect.poll(() => page.getByLabel('哪一件').locator('option:checked').textContent()).toContain('搬遷')
    await page.keyboard.type('2'); await page.keyboard.press('Enter')
    await page.getByRole('button', { name: /^搬遷，2027\/01\/13 到 2027\/01\/15/ }).waitFor()
    await page.getByRole('button', { name: /^油漆，/ }).click()
    await page.getByRole('button', { name: '延後或提前「油漆」' }).waitFor()
  } finally { await world.close() }
})

test('後面的工作可以一起延後，也能一步一步退回', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await TASKS.find((t) => t.id === '工期往後延')!.before!(world.call, world.pool)
    const page = await world.open(browser)
    page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('裝修工程', { exact: true }).click()
    await view(page, '工程進度')
    const box = (await page.getByRole('button', { name: /^油漆，/ }).boundingBox())!, day = (box.width + 6) / 5
    await page.mouse.move(box.x + 30, box.y + 10); await page.mouse.down(); await page.mouse.move(box.x + 30 + day * 3, box.y + 10, { steps: 6 }); await page.mouse.up()
    await page.getByRole('button', { name: '「搬遷、驗收」也延 3 天' }).click()
    await page.getByRole('button', { name: /^搬遷，2027\/01\/14 到 2027\/01\/16/ }).waitFor()
    await page.getByRole('button', { name: /^驗收，2027\/01\/17/ }).waitFor()
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await page.getByRole('button', { name: /^搬遷，2027\/01\/11 到/ }).waitFor()
    await page.getByRole('button', { name: /^油漆，2027\/01\/07 到/ }).waitFor()
  } finally { await world.close() }
})

test('貼上後先不加名單，訊息會留著；這段時間自己填好的不會被蓋掉', { timeout: 40_000 }, async () => {
  const task = TASKS.find((t) => t.id === '貼上幾筆外借')!
  const world = await newWorld()
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('外借紀錄', { exact: true }).click()
    await page.getByRole('gridcell', { name: '投影機 A' }).click()
    await page.evaluate((t) => navigator.clipboard.writeText(t), '掃描器\n麥克風')
    await page.keyboard.press('Control+v')
    const offer = page.getByRole('button', { name: '加進「設備」並填上' })
    await offer.waitFor()
    expect(await page.locator('.toast').innerText()).not.toContain('修改了')
    // 沒有貼上的格子保留原本的內容。
    await page.getByRole('gridcell', { name: '投影機 A' }).waitFor()
    await page.waitForTimeout(13_000)
    // 這一格已經選到了，再點一下就打開清單。
    await page.getByRole('gridcell', { name: '投影機 A' }).click()
    await page.locator('.choices').getByText('筆電 07').click()
    expect(await offer.count()).toBe(1)
    await offer.click()
    await page.getByText('有 1 筆後來又改過，保留現在的內容').waitFor()
    await page.getByRole('gridcell', { name: '麥克風' }).waitFor()
    expect(await page.getByRole('gridcell', { name: '掃描器' }).count()).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('可以挑好幾個的欄位能改回只挑一個，還有好幾個的會說出是哪幾筆', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables/專案/fields', { name: '合作客戶', kind: 'links', linkTable: '客戶' })
  const { rows } = await world.pool.query<{ id: string; name: string }>('select id::text, "名稱" as name from public."專案" order by id limit 2')
  await world.call('POST', '/tables/專案/changes', { update: [{ id: rows[0]!.id, values: { 合作客戶: '1\n2' } }, { id: rows[1]!.id, values: { 合作客戶: '1' } }] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    const change = async () => {
      await page.getByRole('columnheader', { name: '合作客戶' }).getByRole('button', { name: '合作客戶' }).click()
      await page.getByText('改名稱、類型或選項').click()
      await page.getByLabel('類型').selectOption('link')
    }
    await change()
    const dialog = page.locator('dialog')
    await dialog.getByText('有 1 筆挑了好幾個').waitFor()
    expect(await dialog.innerText()).toContain(`「${rows[0]!.name}」`)
    expect(await dialog.locator('.primary').isDisabled()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-one.png` })
    await dialog.getByRole('button', { name: '取消' }).click()
    await world.call('POST', '/tables/專案/changes', { update: [{ id: rows[0]!.id, values: { 合作客戶: '2' } }] })
    await change()
    await dialog.locator('.primary').click()
    await page.getByText('「合作客戶」改成只挑一個了').waitFor()
    await page.locator('td[data-kind=link]').first().waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('從格子直接打開挑好的那一筆，不會變成編輯', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    const cell = page.locator('td[data-kind=link]', { hasText: '山海精機' }).first()
    await cell.hover()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-goto.png` })
    await cell.getByRole('link', { name: '打開「山海精機」' }).click()
    await page.getByRole('heading', { name: '客戶', exact: true }).waitFor()
    await page.locator('.panel').getByText('山海精機').first().waitFor()
    await page.goBack()
    await page.getByRole('heading', { name: '專案', exact: true }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('欄位名稱只是和某張表像時也會問，但不先選好', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.keyboard.type('介紹客戶')
    const dialog = page.locator('dialog')
    expect(await dialog.getByLabel('自己打字').isChecked()).toBe(true)
    await dialog.getByLabel('從「客戶」挑選').check()
    await dialog.getByLabel('只有一個').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-like.png` })
    await dialog.locator('.primary').click()
    await page.getByRole('columnheader', { name: '介紹客戶' }).waitFor()
    // 說的是客戶的電話，不是客戶。
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.keyboard.type('客戶電話')
    expect(await dialog.getByText('要怎麼填？').count()).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('名稱只是像的，依內容對得上多少先選好；「先不要」換一台電腦也不再問', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '廠商名單', fields: [{ name: '名稱', kind: 'text' }] })
  await world.call('POST', '/tables', { name: '備用廠商', fields: [{ name: '名稱', kind: 'text' }] })
  for (const 名稱 of ['順發水電', '冠宇空調', '安心消防']) await world.call('POST', '/tables/廠商名單/rows', { values: { 名稱 } })
  await world.call('POST', '/tables', { name: '請購單', fields: [{ name: '品項', kind: 'text' }, { name: '承辦廠商', kind: 'text' }] })
  for (const [品項, 承辦廠商] of [['燈管', '順發水電'], ['濾網', '冠宇空調'], ['滅火器', '安心消防'], ['紙', '街角文具']]) await world.call('POST', '/tables/請購單/rows', { values: { 品項, 承辦廠商 } })
  let page = await world.open(browser, {})
  page.setDefaultTimeout(5000)
  try {
    await page.locator('.sidebar').getByText('請購單', { exact: true }).click()
    await page.getByText('「承辦廠商」要不要改成用挑的？').waitFor()
    // 表格清單剛好在按之前重新讀取：那時查的建議晚一點才回來，也不能又問一次。
    const old = await world.call('GET', '/tables/請購單/advice')
    let asked!: () => void, back!: () => void
    const before = new Promise<void>((done) => { asked = done }), after = new Promise<void>((done) => { back = done })
    // 不再攔截（unroute）時若還有一次在等，Playwright 已經替它放行，再回一次會出錯，所以不理會。
    await page.route(/\/advice$/, async (route) => { asked(); await new Promise((done) => setTimeout(done, 1200)); await route.fulfill({ json: old }).catch(() => {}); back() })
    await world.call('POST', '/tables/請購單/fields', { name: '用途', kind: 'text' })
    await before
    await page.getByRole('button', { name: '先不要' }).click()
    await after; await page.waitForTimeout(300); await page.unroute(/\/advice$/)
    await expect.poll(() => page.getByText('要不要改成用挑的？').count()).toBe(0)
    await page.getByRole('columnheader', { name: '承辦廠商' }).getByRole('button', { name: '承辦廠商' }).click()
    await page.getByText('改成從另一張表挑選').click()
    const from = page.locator('dialog').getByLabel('從哪張表挑選')
    await expect.poll(() => from.inputValue()).toBe('廠商名單')
    await page.getByText('廠商名單（4 個名稱裡有 3 個在這裡）').waitFor({ state: 'attached' })
    await page.locator('dialog').getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: '新增表格' }).click(); await page.getByRole('button', { name: /^從空白開始/ }).click()
    await page.getByLabel('表格名稱').fill('維修紀錄')
    await page.getByLabel('欄位 1', { exact: true }).fill('維修項目')
    await page.getByLabel('欄位 2', { exact: true }).fill('承辦廠商')
    await page.getByText('「請購單」的「承辦廠商」打過 4 個名稱，有 3 個在「廠商名單」裡。').waitFor()
    expect(await page.getByLabel('從「廠商名單」挑選').isChecked()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-hint.png` })
    await page.getByRole('button', { name: '建立表格' }).click()
    await page.getByRole('heading', { name: '維修紀錄' }).waitFor()
    expect((await world.pool.query(`select from pg_constraint where contype = 'f' and conrelid = 'public."維修紀錄"'::regclass and confrelid = 'public."廠商名單"'::regclass`)).rowCount).toBe(1)

    await page.context().close()
    page = await world.open(browser, {})
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('請購單', { exact: true }).click()
    await page.getByRole('columnheader', { name: '承辦廠商' }).waitFor(); await page.waitForTimeout(600)
    expect(await page.getByText('「承辦廠商」要不要改成用挑的？').count()).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('從另一張表挑的欄位可以改回自己打字，內容與帶出來的欄位都留著', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, {})
  page.setDefaultTimeout(4000)
  try {
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    await page.getByRole('columnheader', { name: '客戶' }).getByRole('button', { name: '客戶' }).click(); await page.getByText('改名稱、類型或選項').click()
    await page.getByLabel('類型').selectOption('text')
    await page.getByText('每一格換成對方的名稱').waitFor()
    await page.getByRole('button', { name: '儲存' }).click()
    await page.getByText('「客戶」改回自己打字了').waitFor()
    await expect.poll(() => page.locator('td[data-kind=text]').getByText('山海精機').count()).toBe(2)
    // 一按復原就接回去；再改一次。
    await page.getByRole('status').getByRole('button', { name: '復原' }).click()
    await page.getByText('已復原：「客戶」再從「客戶」挑選').waitFor()
    await expect.poll(() => page.locator('td[data-kind=link]').getByText('山海精機').count()).toBe(2)
    await page.getByRole('columnheader', { name: '客戶' }).getByRole('button', { name: '客戶' }).click(); await page.getByText('改名稱、類型或選項').click()
    await page.getByLabel('名稱', { exact: true }).fill('客戶名')
    await page.getByLabel('類型').selectOption('text')
    await page.getByRole('button', { name: '儲存' }).click()
    await page.getByText('「客戶名」改回自己打字了').waitFor()
    // 一起改掉的名稱也回來。
    await page.getByRole('button', { name: '復原', exact: true }).first().click()
    await page.getByRole('columnheader').getByRole('button', { name: '客戶', exact: true }).waitFor()
    await page.getByRole('columnheader', { name: '客戶' }).getByRole('button', { name: '客戶' }).click(); await page.getByText('改名稱、類型或選項').click()
    await page.getByLabel('類型').selectOption('text')
    await page.getByRole('button', { name: '儲存' }).click()
    await page.getByText('「客戶」改回自己打字了').waitFor()
    // 剛改回來，不要馬上又問要不要改成用挑的。
    await page.reload()
    await page.getByRole('columnheader', { name: '客戶' }).waitFor(); await page.waitForTimeout(500)
    expect(await page.getByText('「客戶」要不要改成用挑的？').count()).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('不打開表格，清單上就看得出哪些表連在一起；旁邊能直接打開關係圖，看不到的表不會出現', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const pairs = [['設備清單', '設備借用'], ['會議室', '會議室借用'], ['部門', '員工名單'], ['設備清單', '保養紀錄'], ['薪資等級', '員工名單']]
  for (const name of new Set([...pairs.flat(), '公告', '停車證', '值班表'])) await world.pool.query(`create table public."${name}" (id bigint generated always as identity primary key, 名稱 text)`)
  for (const [to, from] of pairs) await world.pool.query(`alter table public."${from}" add column "${to === '薪資等級' ? '級別' : to}" bigint references public."${to}"(id)`)
  try {
    for (const phone of [false, true]) {
      const page = await world.open(browser, { phone })
      page.setDefaultTimeout(5000)
      const shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-list-${name}-${phone ? 'phone' : 'wide'}.png` }) }
      const row = (name: string) => page.locator('.side-table').filter({ has: page.getByRole('button', { name, exact: true }) })
      const near = () => page.locator('.side-table[data-near] > button:first-child').allInnerTexts()
      await row('設備清單').waitFor()
      // 相連的排在一起，用一條線括起來；沒有連的沒有線。
      const all = await page.locator('.side-table').evaluateAll((l) => l.map((e) => [e.querySelector('button')!.innerText, (e as HTMLElement).dataset.run ?? '']))
      const from = all.findIndex(([n]) => n === '設備清單')
      expect(all.slice(from, from + 3).map(([, run]) => run)).toEqual(['first', 'mid', 'last'])
      expect(all.slice(from, from + 3).map(([n]) => n).toSorted()).toEqual(['保養紀錄', '設備借用', '設備清單'].toSorted())
      expect(all.find(([n]) => n === '公告')).toEqual(['公告', ''])
      expect(await page.locator('.side-head').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
      if (!phone) {
        await row('設備清單').hover()
        expect((await near()).toSorted()).toEqual(['保養紀錄', '設備借用'].toSorted())
        await shot('hover')
      } else { await row('設備清單').scrollIntoViewIfNeeded(); await shot('open') }
      // 「⋯」裡列出連在一起的，按了就過去；手機沒有「滑過」，也看得到。
      await page.getByRole('button', { name: '「設備借用」的選項' }).click()
      // 選單最下面一項不會被手機的下面那一排蓋住。
      expect(await page.locator('.side-list .menu').evaluate((e) => { const m = e.getBoundingClientRect(), bar = document.querySelector('.bottombar')?.getBoundingClientRect().top || innerHeight; return m.bottom <= bar })).toBe(true)
      await shot('menu')
      await page.locator('.side-list .menu').getByText('設備清單', { exact: true }).click()
      await page.getByRole('heading', { name: '設備清單', exact: true }).waitFor()
      if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
      await page.locator('.side-head').getByRole('button', { name: '看關係圖' }).click()
      await page.getByRole('heading', { name: '表格之間的關係' }).waitFor(); await page.locator('.table-box').first().waitFor()
      if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
      await page.getByRole('button', { name: '找所有表格' }).click()
      const together = page.getByRole('region', { name: '連在一起的表格' })
      await together.waitFor()
      expect(await together.getByRole('listitem').filter({ hasText: '設備清單' }).getByRole('link').count()).toBe(3)
      expect(await together.getByText('公告').count()).toBe(0)
      await shot('find')
      await page.context().close()
    }
    // 沒有開放給他的表，不會因為有人連到它就露出名稱。
    const mate = await world.open(browser, { as: 'view' })
    const { members } = await world.call('GET', '/members') as { members: { userId: string; email: string }[] }
    await world.call('PUT', `/members/${members.find((m) => m.email.startsWith('reader'))!.userId}/limits/薪資等級`, { match: 'all', filters: [], hidden: true })
    await mate.reload()
    const list = mate.locator('.side-table').filter({ has: mate.getByRole('button', { name: '員工名單', exact: true }) })
    await list.waitFor()
    await list.hover(); await mate.getByRole('button', { name: '「員工名單」的選項' }).click()
    await mate.locator('.side-list .menu').getByText('部門', { exact: true }).waitFor()
    expect(await mate.content()).not.toContain('薪資等級')
    await mate.keyboard.press('Escape')
    await mate.getByRole('button', { name: '找所有表格' }).click()
    await mate.getByRole('region', { name: '連在一起的表格' }).getByRole('link', { name: '員工名單' }).waitFor()
    expect(await mate.content()).not.toContain('薪資等級')
    await mate.context().close()
  } finally {
    await world.close()
  }
})

/** 眼睛會覺得亂的地方，直接在畫面上量：字太小或被切掉、表疊在一起、線穿過表、線壓到字、左邊沒對齊。 */
const untidy = (page: Page) => page.locator('.relations').evaluate((root) => {
  const bad: string[] = []
  const hit = (a: DOMRect, b: DOMRect, by = 1) => a.left < b.right - by && a.right > b.left + by && a.top < b.bottom - by && a.bottom > b.top + by
  for (const d of root.querySelectorAll<HTMLElement>('.diagram')) {
    const boxes = [...d.querySelectorAll<HTMLElement>('.table-box')], words = [...d.querySelectorAll('.wire-word')], frame = d.getBoundingClientRect()
    if (d.scrollWidth > d.clientWidth + 1) bad.push('左右放不下')
    for (const b of boxes) {
      const r = b.getBoundingClientRect(), name = b.querySelector('span')!
      if (parseFloat(getComputedStyle(name).fontSize) < 14) bad.push(`字太小 ${b.title}`)
      if (name.scrollHeight > name.clientHeight + 6 || name.scrollWidth > name.clientWidth + 1) bad.push(`名稱被切掉 ${b.title}`)
      if (r.left < frame.left - 1 || r.right > frame.right + 1) bad.push(`超出去 ${b.title}`)
      for (const o of boxes) if (o !== b && hit(r, o.getBoundingClientRect())) bad.push(`疊在一起 ${b.title} ${o.title}`)
      for (const w of words) if (hit(r, w.getBoundingClientRect())) bad.push(`字壓到表 ${b.title}`)
    }
    for (const p of d.querySelectorAll<SVGPathElement>('.wire > path:not(.tip)')) {
      const at = p.ownerSVGElement!.getBoundingClientRect(), length = p.getTotalLength()
      for (let i = 2; i < length - 2; i += 2) {
        const { x, y } = p.getPointAtLength(i), dot = new DOMRect(at.left + x - .5, at.top + y - .5, 1, 1)
        for (const e of [...boxes, ...words]) { const r = e.getBoundingClientRect(), trim = e instanceof SVGElement ? 3 : 1; if (hit(dot, new DOMRect(r.left, r.top + trim, r.width, r.height - 2 * trim), 0)) { bad.push(`線碰到 ${e.textContent}`); i = length } }
      }
    }
  }
  return [...new Set(bad)]
})

test('關係圖一眼看得懂：對齊、線不碰到表和字；滑到一張只亮它的線，範本和沒連的另外放', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const pairs = [['客戶', '商機'], ['商機', '報價單'], ['客戶', '訂單'], ['訂單', '訂單明細'], ['產品', '訂單明細'], ['訂單', '出貨單'], ['產品', '庫存'], ['倉庫', '庫存'], ['往來公司', '名片'], ['名片', '往來紀錄'], ['設備清單', '設備借用'], ['設備清單', '保養紀錄'], ['會議室', '會議室借用'], ['範本-車款規格', '範本-車色與選配']]
  for (const name of new Set([...pairs.flat(), '公告', '範本-停車證'])) await world.pool.query(`create table if not exists public."${name}" (id bigint generated always as identity primary key, 名稱 text)`)
  for (const [to, from] of pairs) await world.pool.query(`alter table public."${from}" add column "${to}" bigint references public."${to}"(id)`)
  await world.call('POST', '/tables/會議室借用/fields', { name: '會用到的設備', kind: 'links', linkTable: '設備清單' })
  try {
    let first: unknown
    for (const phone of [false, true, false]) {
      const page = await world.open(browser, { phone })
      page.setDefaultTimeout(5000)
      const box = (name: string) => page.locator(`[data-table="${name}"]`), shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-map-${name}-${phone ? 'phone' : 'wide'}.png` }) }
      await page.locator('.side-head').getByRole('button', { name: '看關係圖' }).click()
      await box('客戶').waitFor()
      await shot('open')
      expect(await untidy(page)).toEqual([])
      expect(await page.getByRole('group', { name: '範本怎麼連' }).locator('.table-box').allInnerTexts()).toEqual(['範本-車款規格', '範本-車色與選配'])
      expect(await page.locator('.alone button').allInnerTexts()).toEqual(['公告', '範本-停車證'])
      if (!phone) {
        // 重新打開，每張表都在同一個地方。
        const places = await page.locator('.table-box').evaluateAll((l) => l.map((e) => [(e as HTMLElement).title, (e as HTMLElement).offsetLeft, (e as HTMLElement).offsetTop]))
        first ??= places
        expect(places).toEqual(first)
        await box('訂單').hover()
        const lit = await page.locator('.wire[data-tone=on]').evaluateAll((l) => l.map((e) => `${(e as SVGElement).dataset.from} ${(e as SVGElement).dataset.to}`))
        expect(lit.toSorted()).toEqual(['客戶 訂單', '訂單 訂單明細', '訂單 出貨單'].toSorted())
        await page.mouse.move(2, 2); await page.locator('.wire[data-tone]').first().waitFor({ state: 'detached' })
      }
      // 點一張表：下面用同一種說法寫它怎麼連，也能打開；那張表還看得到。
      await box('設備清單').click()
      const about = page.getByRole('region', { name: '「設備清單」怎麼連' })
      expect((await about.getByRole('listitem').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())).toEqual(['有很多 保養紀錄 保養紀錄的「設備清單」欄', '設備借用 設備借用的「設備清單」欄', '兩邊都有很多 會議室借用 會議室借用的「會用到的設備」欄'])
      expect(await box('設備清單').evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + 20, r.top + 20)) })).toBe(true)
      expect(await about.getByRole('button', { name: '打開「設備清單」' }).evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + 20, r.top + 10)) })).toBe(true)
      await shot('picked')
      await about.getByRole('button', { name: '看全部' }).click(); await about.waitFor({ state: 'detached' })
      await box('設備清單').click(); await about.getByRole('button', { name: '打開「設備清單」' }).click()
      await page.getByRole('heading', { name: '設備清單', exact: true }).waitFor()
      await page.context().close()
    }
  } finally {
    await world.close()
  }
})

test('表名下面看得到關聯，按了就過去；刪除時可以挑連著的一起刪，一次復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, {})
  page.setDefaultTimeout(5000)
  const total = async (table: string) => { await page.locator('.sidebar').getByText(table, { exact: true }).click(); await page.getByRole('heading', { name: table, exact: true }).waitFor() }
  try {
    await total('專案')
    const row = page.getByRole('navigation', { name: '和這張表有關聯的表格' })
    expect((await row.innerText()).replace(/\s+/g, ' ')).toBe('關聯 客戶 有很多 專案 有很多 工作 看關係圖')
    // 誰負責、哪天更新比較晚才讀到，排在關聯後面；不然正要按的時候表名會移開，按到別的地方。
    await page.locator('.care-line button, .care-line [role=button]').first().waitFor()
    expect(await page.evaluate(() => { const x = (q: string) => Math.round(document.querySelector(q)!.getBoundingClientRect().left); return x('.care-line') > x('.linked-row') })).toBe(true)
    await row.getByRole('link', { name: '客戶' }).click(); await page.getByRole('heading', { name: '客戶', exact: true }).waitFor()
    await page.getByLabel('打開「山海精機」').click(); await page.getByRole('button', { name: /^刪除這筆/ }).click()
    const dialog = page.locator('dialog', { hasText: '刪除「山海精機」？' })
    await dialog.getByText('專案（2 筆）').waitFor()
    await dialog.getByRole('button', { name: '取消' }).click(); expect(await page.getByText('共 4 筆').count()).toBe(1)
    await page.getByRole('button', { name: /^刪除這筆/ }).click()
    await dialog.getByLabel(/^產線看板/).check(); await dialog.getByRole('button', { name: '一共刪除 2 筆' }).click()
    await page.getByText('已刪除「山海精機」和連著的 1 筆').waitFor()
    await total('專案'); await page.getByText('共 5 筆').waitFor(); await page.getByRole('gridcell', { name: '設備保養紀錄' }).waitFor()
    await total('客戶'); await page.getByText('共 3 筆').waitFor()
    await page.locator('.grid').focus(); await page.keyboard.press('Control+z'); await page.getByText('共 4 筆').waitFor()
    await total('專案'); await page.getByText('共 6 筆').waitFor()
    await expect.poll(() => page.getByRole('gridcell', { name: '山海精機' }).count()).toBe(2)
    await row.getByRole('button', { name: '看關係圖' }).click(); await page.getByRole('heading', { name: '「專案」怎麼連' }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：從「最近刪除的資料」救回時，一起刪的也回來，並說出是哪幾筆；救不回來的也說`, { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(6000)
  const shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${phone ? '手機' : '電腦'}-${name}.png` }) }
  const tasks = async () => (await world.pool.query(`select t.名稱 as name, p.名稱 as project from 工作 t left join 專案 p on p.id = t.專案 order by t.id`)).rows
  const remove = page.locator('dialog', { hasText: '刪除「線上課程平台」？' }), trash = page.locator('dialog', { hasText: '最近刪除的資料' })
  const both = async () => {
    await (phone ? page.locator('.cards').getByText('線上課程平台', { exact: true }).first() : page.getByLabel('打開「線上課程平台」')).click()
    await page.getByRole('button', { name: /^刪除這筆/ }).click()
    await remove.getByLabel(/^設定付款流程/).check()
    await remove.getByRole('button', { name: '一共刪除 2 筆' }).click()
    await page.getByText('已刪除「線上課程平台」和連著的 1 筆').waitFor()
    // 重新整理以後沒有「復原」可以按，只能從這裡救。
    await page.reload()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByRole('button', { name: /^最近刪除的資料/ }).click()
    await trash.getByRole('listitem').filter({ hasText: '線上課程平台' }).getByRole('button', { name: '復原' }).click()
    await trash.getByText('「線上課程平台」已經救回來了').waitFor()
  }
  try {
    const before = await tasks()
    if (phone) await page.getByText('專案', { exact: true }).first().click(); else await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    await both()
    await trash.getByText('工作「設定付款流程」', { exact: true }).waitFor()
    await shot('救回')
    expect(await tasks()).toEqual(before)
    await trash.getByRole('button', { name: '關閉' }).click()
    // 有一筆現在放不回去：專案照樣回來，也說出是哪一筆、為什麼。
    await world.pool.query(`create function 擋() returns trigger language plpgsql as $$ begin if new.名稱 = '設定付款流程' then raise unique_violation; end if; return new; end $$; create trigger 擋 before insert on 工作 for each row execute function 擋()`)
    await both()
    await trash.getByText('工作「設定付款流程」沒有救回：已經有相同的值').waitFor()
    expect(await trash.getByText('一起刪掉的也回來了').count()).toBe(0)
    await shot('有一筆救不回')
    const box = (await trash.getByRole('alert').boundingBox())!, size = page.viewportSize()!
    expect(box.x >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height).toBe(true)
    expect(await tasks()).toEqual(before.filter((t) => t.name !== '設定付款流程'))
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('改錯好幾筆時，可以從「最近改了什麼」一次改回去', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：把改錯的救回來')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  const zeros = () => world.pool.query('select from 價目表 where 單價 = 0').then((r) => r.rowCount)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('價目表', { exact: true }).click()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('最近改了什麼', { exact: true }).click()
    await page.getByLabel('全部勾選').check()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-recent.png` })
    expect(await zeros()).toBe(4)
    await page.getByRole('button', { name: '把這 4 筆改回去' }).click()
    await page.getByText('已把 4 筆改回原本的內容').waitFor()
    expect(await zeros()).toBe(0)
    // 改回去之後，原本那幾次修改就不能再勾了。
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('最近改了什麼', { exact: true }).click()
    await expect.poll(() => page.locator('.recent').getByText('後來又改過').count()).toBe(4)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機上可以就地新增選項、一按填今天，新增的被篩選藏起來時會說', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：用手機巡檢')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('滅火器', { exact: true }).click()
    await page.getByRole('button', { name: '滅火器 02' }).click()
    const panel = page.locator('.panel')
    // 選項少時直接列出來；要加新的，按「＋ 別的…」就能打字。
    await panel.getByRole('button', { name: '＋ 別的…' }).first().click()
    await page.keyboard.insertText('要換')
    await panel.getByRole('button', { name: '加上' }).click()
    await panel.getByRole('button', { name: '要換', pressed: true }).waitFor()
    await panel.getByRole('button', { name: '今天' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-phone.png` })
    await panel.getByRole('button', { name: '儲存' }).click()
    await expect.poll(() => world.pool.query('select from 滅火器 where 狀態 = $1 and 檢查日期 = $2', ['要換', '2026-12-28']).then((r) => r.rowCount)).toBe(1)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('報告裡直接放進「還沒完成」的清單，不必先回表格篩選', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：交維修月報')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    await page.getByText('＋ 圖表、日曆…').click()
    await page.locator('.layouts').getByText('報告', { exact: true }).click()
    await page.getByRole('button', { name: '建立報告' }).click()
    await page.getByText('＋ 放進數字、圖或清單').click()
    await page.getByLabel('只列哪一種').selectOption({ label: '狀態是「處理中」' })
    await page.locator('.tile-new', { has: page.getByLabel('只列哪一種') }).getByRole('button', { name: '放進來' }).click()
    await page.locator('.tile-list').getByText('5 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-list.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('處理大家的回覆：改好就結案，並回到名單', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：處理大家的回報')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('通訊錄', { exact: true }).click()
    await page.getByRole('button', { name: '看誰回覆了' }).click()
    await page.getByRole('button', { name: '打開來改' }).last().click()
    await page.locator('.panel').getByText(/座位搬到/).waitFor()
    await page.locator('.panel').getByLabel('座位').fill('5 樓 C9')
    await page.locator('.panel').getByRole('button', { name: '儲存' }).click()
    await page.getByText('要你修改的（1）').waitFor()
    // 改成的座位剛好和別人一樣，回到名單時要說。
    await page.getByText(/改好了，不過「許書豪」的「座位」也是「5 樓 C9」/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-settle.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('貼上整份新名單時，列出名單上沒有的人，勾選就一起刪除，也能一次復原', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：每月更新名冊')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  const count = () => world.pool.query('select from 員工名冊').then((r) => r.rowCount)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('員工名冊', { exact: true }).click()
    await page.locator('.grid').waitFor()
    await page.evaluate((t) => navigator.clipboard.writeText(t), task.clipboard!)
    await page.keyboard.press('Control+v')
    await page.getByText('2 筆不在這份名單上').waitFor()
    await page.getByLabel('一起刪除（可以復原）').check()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-absent.png` })
    await page.getByRole('button', { name: '新增 3 筆、修改 4 筆、刪除 2 筆' }).click()
    await page.getByText(/新增了 3 筆，修改了 4 筆（「部門」4 筆：.+），刪除了 2 筆/).waitFor()
    expect(await count()).toBe(41)
    await page.locator('.toast').getByText('復原').click()
    await expect.poll(count).toBe(40)
    expect((await world.pool.query(`select from 員工名冊 where 工號 = 'A109'`)).rowCount).toBe(1)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機上只先列出篩選，挑好就收起來；報告預設放一份還沒完成的清單', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：用手機巡檢')!.before!(world.call, world.pool)
  await HARDER.find((t) => t.id === '難題：交維修月報')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  const wide = await world.open(browser)
  try {
    page.setDefaultTimeout(5000); wide.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('滅火器', { exact: true }).first().click()
    await page.getByRole('button', { name: '篩選' }).click()
    expect(await page.getByRole('button', { name: /^排序( \d+)?$/ }).isVisible()).toBe(false)
    await page.locator('.field-choices').getByRole('button', { name: '狀態' }).click()
    // 可以勾好幾個，按「完成」才收起來。
    await page.locator('.choices').getByText('還沒檢查', { exact: true }).click()
    await page.locator('.choices').getByRole('button', { name: '選好了' }).click()
    await page.locator('.toolbar .popover').waitFor({ state: 'detached' })
    await page.getByText('共 8 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-small.png` })
    await page.getByRole('button', { name: /^排序、|其他工具/ }).click()
    await page.getByRole('button', { name: '排序' }).waitFor()

    await wide.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    await wide.getByText('＋ 圖表、日曆…').click()
    await wide.locator('.layouts').getByText('報告', { exact: true }).click()
    await wide.getByRole('button', { name: '建立報告' }).click()
    await wide.locator('.tile-list').getByText('還沒完成的').waitFor()
    await expect.poll(() => wide.locator('.tile h2').allTextContents()).toEqual(['每月費用', '各地點費用', '還沒完成的5 筆'])
    await wide.locator('.tile-list').getByText('5 筆').waitFor()
    if (process.env.SHOT) await wide.screenshot({ path: `${process.env.SHOT}-report.png`, fullPage: true })
  } finally {
    await page.context().close(); await wide.context().close()
    await world.close()
  }
})

test('貼上的一欄都是另一張表的名稱時，先說建好後可以接起來；列印可以改依名稱排', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：廠商與採購')!
  await task.before!(world.call, world.pool)
  await HARDER.find((t) => t.id === '難題：把改錯的救回來')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.evaluate((t) => navigator.clipboard.writeText(t), task.clipboard!)
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.keyboard.press('Control+v')
    await page.getByText('「廠商」裡的名稱都在「廠商名單」這張表').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-known.png` })
    await page.getByRole('button', { name: '取消' }).first().click()
    await page.locator('.sidebar').getByText('價目表', { exact: true }).click()
    await page.getByRole('button', { name: '排序' }).click()
    await page.locator('.field-choices').getByRole('button', { name: '單價' }).click()
    await page.locator('[data-use=tools]').click(); await page.locator('[data-use=print]').click()
    await page.getByLabel('順序').selectOption({ label: '依「品名」排' })
    await page.evaluate(() => { window.print = () => {} })
    await page.getByRole('button', { name: '印出來' }).click()
    await page.locator('.print-sheet tbody tr').first().waitFor({ state: 'attached' })
    const names = await page.locator('.print-sheet tbody tr td:first-child').allTextContents()
    expect(names.length).toBe(31)
    expect(names.slice(0, 2)).toEqual((await world.pool.query('select 品名 from 價目表 order by 品名 limit 2')).rows.map((r) => r.品名))
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('圖上可以並排比預算和實際：還沒有實際的月份不算進去，點長條看得到資料，改資料改到對的欄位', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '部門費用', fields: ['項目', '月份', '部門', '預算', '實際支出'], kinds: ['text', 'date', 'select', 'number', 'number'],
    rows: [['一月', '2026/01/01', '總務', '1000', '900'], ['二月', '2026/02/01', '總務', '1000', '1300'], ['三月', '2026/03/01', '總務', '1000', '']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('部門費用', { exact: true }).click()
    await page.getByRole('button', { name: /圖表、日曆/ }).click()
    await page.getByText('圖表', { exact: true }).first().click()
    await page.getByRole('button', { name: '每月預算和實際支出', exact: true }).click()
    // 還沒存就看得到答案。
    await page.getByRole('dialog').getByText('「實際支出」比「預算」多 200').waitFor()
    expect((await world.pool.query(`select from tabloom.views where kind = 'chart' and table_name = '部門費用'`)).rowCount).toBe(0)
    await page.getByRole('dialog').getByRole('button', { name: /^建立/ }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByText('「實際支出」比「預算」多 200（是「預算」的 110%）。超出最多的是2026/02，多 300。「預算」合計 2,000，「實際支出」合計 2,200，只算都有填的 2 筆（2026/01 到 2026/02），另外 1 筆還沒填齊。').waitFor()
    await page.locator('table.numbers tbody tr').first().waitFor()
    expect((await page.locator('table.numbers tbody tr').allInnerTexts()).map((t) => t.split(/\s+/))).toEqual([['2026/01', '1,000', '900', '-100', '90%'], ['2026/02', '1,000', '1,300', '+300', '130%'], ['2026/03', '1,000', '－', '－', '－']])
    // 四種畫法都畫得出兩個數字。
    for (const [shape, shown] of [['橫條', '.fill[data-series="1"]'], ['對照表', '.cross th:has-text("實際支出")'], ['折線', 'path.stroke[data-hue="2"]'], ['直條', '.fill[data-series="1"]']] as const) {
      await page.getByRole('button', { name: shape, exact: true }).click()
      await page.locator(shown).first().waitFor()
    }
    // 不分月份時，還沒有實際的那一筆預算不能算進去，否則看起來沒有超支；要整年一起算也可以。
    await page.getByLabel('依哪個欄位分類').or(page.locator('.toolbar select').first()).first().selectOption({ label: '依「部門」' })
    await page.getByText('「預算」合計 2,000，「實際支出」合計 2,200').waitFor()
    await page.getByText('另外 1 筆還沒填齊').waitFor()
    await page.locator('.fill[data-series="1"]').first().click()
    await page.locator('.pick').getByText('2 筆，點一下看完整內容').waitFor()
    await page.locator('.pick').getByRole('button', { name: '關閉' }).click()
    await page.getByRole('button', { name: '也算進去' }).click()
    await page.getByText('「預算」合計 3,000，「實際支出」合計 2,200').waitFor()
    await page.getByRole('button', { name: '只比都有填的' }).click()
    await page.locator('.toolbar select').first().selectOption({ label: '依「月份」' })
    await page.locator('.fill[data-series="1"]').first().click()
    await page.locator('.pick').getByText('一月').waitFor()
    await page.locator('.pick').getByRole('button', { name: '關閉' }).click()
    // 拖「實際支出」那一條，「預算」不變。
    await page.getByRole('button', { name: '改資料' }).click()
    await page.getByText(/改數字，或點一下/).waitFor()
    await page.waitForTimeout(200)
    const bar = (await page.locator('.fill[data-series="1"]').first().boundingBox())!
    await page.mouse.move(bar.x + bar.width / 2, bar.y + 5); await page.mouse.down(); await page.mouse.move(bar.x + bar.width / 2, bar.y - 20, { steps: 4 }); await page.mouse.up()
    await page.getByText(/已把「2026\/01」的「實際支出」改成/).waitFor()
    const { rows } = await world.pool.query(`select "預算"::int as plan, "實際支出"::int as real from public."部門費用" order by "月份"`)
    expect(rows[0].plan).toBe(1000); expect(rows[0].real).toBeGreaterThan(900); expect(rows.slice(1)).toEqual([{ plan: 1000, real: 1300 }, { plan: 1000, real: null }])
    await page.getByRole('button', { name: '改好了' }).click()
    if (await page.getByRole('button', { name: '調整這張圖' }).count()) await page.getByRole('button', { name: '調整這張圖' }).click()
    await page.getByLabel('和哪一欄比').selectOption({ label: '不比' })
    await page.getByLabel('分開看').waitFor()
  } finally { await page.context().close(); await world.close() }
})

test('只看每組的數字時，下載的也是每組的數字；圖表的數字也能下載', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：交維修月報')!.before!(world.call, world.pool)
  const config = { ...emptyConfig(), group: '地點', folded: true, totals: { 費用: 'sum' } }
  await world.call('POST', '/tables/維修紀錄/views', { kind: 'grid', name: '各地點', config })
  await world.call('POST', '/tables/維修紀錄/views', { kind: 'chart', name: '交叉', config: { ...emptyConfig(), by: '報修日', chart: { shape: 'table', every: 'month', split: '地點', total: { field: '費用', op: 'sum' } } } })
  const { rows: want } = await world.pool.query<{ place: string; n: string; cost: string }>(`select "地點" as place, count(*)::text as n, sum("費用")::text as cost from public."維修紀錄" group by 1`)
  const page = await world.open(browser)
  const cells = async (press: () => Promise<unknown>) => {
    const [file] = await Promise.all([page.waitForEvent('download'), press()])
    const [sheet] = await openXlsx(new Uint8Array(await readFile(await file.path())))
    return (await sheet!.read()).rows
  }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    await page.getByRole('button', { name: '各地點', exact: true }).click()
    // 打開選單時，旁邊的按鈕和下面的表格都不能動。
    const tools = page.locator('[data-use=tools]'), undo = page.locator('[data-guide=undo]'), at = async () => [await undo.boundingBox(), await page.locator('.grid').boundingBox()]
    await undo.waitFor(); await page.locator('.grid').waitFor()
    // 換畫面時工具列會重畫，等它停下來再量，不然量到的是換掉的那一個。
    let still = await at()
    await expect.poll(async () => { const last = still; still = await at(); return still.every(Boolean) && JSON.stringify(still) === JSON.stringify(last) }).toBe(true)
    await tools.click()
    expect(await at()).toEqual(still)
    const groups = await cells(() => page.getByRole('button', { name: '下載每組的數字' }).click())
    await page.getByText('已下載「維修紀錄 - 各地點.xlsx」').waitFor()
    expect(groups[0]).toEqual(['地點', '筆數', '費用（加總）'])
    expect(groups).toHaveLength(want.length + 2)
    for (const w of want) expect(groups).toContainEqual([w.place, w.n, w.cost])
    expect(groups.at(-1)).toEqual(['合計', '60', String(want.reduce((s, w) => s + Number(w.cost), 0))])
    await page.getByRole('button', { name: '交叉' }).click()
    const cross = await cells(() => page.getByRole('button', { name: '下載這些數字' }).click())
    expect(cross[0]![0]).toBe('報修日')
    expect([...cross[0]!.slice(1, -1)].sort()).toEqual(want.map((w) => w.place).sort())
    expect(cross.at(-1)!.at(-1)).toBe(groups.at(-1)!.at(-1))
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機上的日曆，按住一件事拖到別天就改日期，停在換月的按鈕上會翻頁', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機日曆：改期與排日期')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  const at = async (name: string) => (await world.pool.query<{ d: string | null }>(`select "預計日期"::text as d from "裝修工作" where "工作" = $1`, [name])).rows[0]!.d
  const middle = async (l: import('playwright-core').Locator): Promise<[number, number]> => { await l.scrollIntoViewIfNeeded(); const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] }
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('裝修工作', { exact: true }).first().click()
    await view(page, '施工日曆')
    await page.getByRole('heading', { name: '2026 年 12 月' }).waitFor()
    const entry = (name: string) => page.locator('.entry', { hasText: name }), day = (d: string) => page.getByRole('listitem', { name: d, exact: true })
    // 一打開就說還有幾筆沒有日期，點了就捲過去。
    await page.getByRole('button', { name: '還有 2 筆沒有日期' }).click()
    await expect.poll(async () => (await entry('電梯保養').boundingBox())!.y).toBeLessThan(page.viewportSize()!.height)
    await day('2026/12/30').scrollIntoViewIfNeeded(); await page.waitForTimeout(500)
    const [x, y] = await middle(entry('冷氣清洗')), b = (await day('2026/12/22').boundingBox())!
    await fingerDrag(page, [x, y], [b.x + b.width / 2, b.y + b.height / 2])
    await page.getByText('已把「冷氣清洗」改到 2026/12/22').waitFor()
    expect(await at('冷氣清洗')).toBe('2026-12-22')
    await day('2026/12/22').locator('.entry', { hasText: '冷氣清洗' }).waitFor()
    await page.waitForTimeout(300)
    // 目標那一格有一半捲到上面去了，照樣放得進去；放到月曆外面會說沒有改到。
    await page.locator('.calendar').evaluate((el) => {
      // 字型不同，高度就不同，所以照星期那一列的下緣算；捲兩次是因為捲了它才會黏在上面。
      for (let i = 0; i < 2; i++) { const cell = el.querySelector('[data-day="2026-12-09"]')!.getBoundingClientRect(); el.scrollTop += cell.top + cell.height / 2 - el.querySelector('.weekdays')!.getBoundingClientRect().bottom }
    }); await page.waitForTimeout(400)
    const half = (await day('2026/12/09').boundingBox())!, box = (await page.locator('.calendar').boundingBox())!
    await fingerDrag(page, await middle(entry('冷氣清洗')), [half.x + half.width / 2, half.y + half.height * 0.75])
    await page.getByText('已把「冷氣清洗」改到 2026/12/09').waitFor(); await day('2026/12/09').locator('.entry').waitFor(); await page.waitForTimeout(300)
    await fingerDrag(page, await middle(entry('冷氣清洗')), [box.width / 2, 20])
    await page.getByText('沒有改到日期').waitFor(); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-miss.png` }); await page.getByRole('button', { name: '知道了' }).click()
    // 停在「下個月」上會翻到一月，再拖到那一天。
    const from = await middle(entry('二樓地板'))
    {
      const cdp = await page.context().newCDPSession(page), send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: [number, number]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] })
      await send('touchStart', from); await page.locator('.held').waitFor()
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-day.png` })
      const next = (await page.locator('.turns').getByRole('button', { name: '下個月' }).boundingBox())!
      await send('touchMove', [next.x + next.width / 2, next.y + next.height / 2])
      await page.getByRole('heading', { name: '2027 年 1 月' }).waitFor()
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-turn.png` })
      const to = (await day('2027/01/08').boundingBox())!, p: [number, number] = [to.x + to.width / 2, to.y + to.height / 2]
      await send('touchMove', p); await page.locator('.held', { hasText: '放開就改到 1/8（五）' }).waitFor()
      await send('touchEnd'); await cdp.detach()
      await page.getByText('已把「二樓地板」改到 2027/01/08').waitFor()
      expect(await at('二樓地板')).toBe('2027-01-08')
    }
  } finally { await page.context().close(); await world.close() }
})

test('手機上的甘特圖，沒點選時滑過去只是捲動；點選後拖中間搬走、拖兩端改長短', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機甘特圖：臨時改期')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  const at = async () => (await world.pool.query<{ d: string }>(`select "開始日"::text || ' ' || "完成日"::text as d from "搬遷" where "項目" = '簽約'`)).rows[0]!.d
  const middle = async (l: Locator): Promise<[number, number]> => { const r = (await l.boundingBox())!; return [r.x + r.width / 2, r.y + r.height / 2] }
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('搬遷', { exact: true }).first().click()
    await view(page, '時程')
    const bar = page.locator('.time-bar > button[aria-label^="簽約，"]'), whole = page.locator('.time-grab:not([data-side])'), side = (s: string) => page.locator(`.time-grab[data-side=${s}]`)
    await bar.waitFor(); await bar.scrollIntoViewIfNeeded(); await page.waitForTimeout(300)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gantt0.png` })
    // 沒點選時，直接滑或按住再滑都不會改到日期。
    for (const hold of [0, 600]) { const p = await middle(bar); await fingerDrag(page, p, [p[0] + 60, p[1]], { hold }); await page.waitForTimeout(300) }
    expect(await at()).toBe('2026-12-25 2026-12-28')
    expect(await page.locator('.held, .bar-card, .time-grab').count()).toBe(0)
    // 點一下只是選起來，兩端出現把手，三個地方都按得到而且不重疊。
    await bar.tap(); await side('end').waitFor()
    expect(await page.locator('.bar-card').count()).toBe(0)
    const [l, m, r] = [(await side('start').boundingBox())!, (await whole.boundingBox())!, (await side('end').boundingBox())!]
    for (const b of [l, m, r]) { expect(b.width).toBeGreaterThanOrEqual(30); expect(b.height).toBeGreaterThanOrEqual(34) }
    expect(l.x + l.width).toBeLessThanOrEqual(m.x + 1); expect(m.x + m.width).toBeLessThanOrEqual(r.x + 1)
    // 從選起來的橫條往上下滑仍然是捲動。
    const v = await middle(whole); await fingerDrag(page, v, [v[0] + 4, v[1] - 70], { hold: 0 }); await page.waitForTimeout(300)
    expect(await at()).toBe('2026-12-25 2026-12-28')
    await bar.scrollIntoViewIfNeeded(); await page.waitForTimeout(200)
    const from = await middle(whole)
    await fingerDrag(page, from, [from[0] + 36, from[1]], { hold: 0, before: async () => {
      await page.locator('.held', { hasText: '放開就改成 12/27（日）到 12/30（三），延後 2 天' }).waitFor()
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gantt.png` })
    } })
    await page.getByText('已把「簽約」改成 2026/12/27 到 2026/12/30').waitFor()
    expect(await at()).toBe('2026-12-27 2026-12-30')
    // 拖完放開不算點一下，不會打開卡片；還選著，可以接著拉長。
    expect(await page.getByRole('form').count()).toBe(0)
    await page.waitForTimeout(300); const e = await middle(side('end'))
    await fingerDrag(page, e, [e[0] + 54, e[1]], { hold: 0, before: async () => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-longer.png` }); await page.locator('.held', { hasText: '到 1/2（六），共 7 天' }).waitFor() } })
    await expect.poll(at).toBe('2026-12-27 2027-01-02')
    await page.waitForTimeout(300); const s = await middle(side('start'))
    await fingerDrag(page, s, [s[0] + 18, s[1]], { hold: 0 })
    await expect.poll(at).toBe('2026-12-28 2027-01-02')
    // 拉過頭也至少留一天。
    await page.waitForTimeout(300); const t = await middle(side('end'))
    await fingerDrag(page, t, [t[0] - 140, t[1]], { hold: 0 })
    await expect.poll(at).toBe('2026-12-28 2026-12-28')
    await world.pool.query(`update "搬遷" set "開始日" = '2026-12-27', "完成日" = '2026-12-30' where "項目" = '簽約'`)
    await page.reload(); await bar.waitFor()
    // 再點一次、或按「改內容」都打開卡片；按 ✕ 就不選了。
    await bar.tap(); await whole.tap(); await page.locator('.bar-card').waitFor(); await page.locator('.bar-card').getByRole('button', { name: '關閉' }).click()
    await page.getByRole('button', { name: '改內容', exact: true }).click(); await page.locator('.bar-card').waitFor(); await page.locator('.bar-card').getByRole('button', { name: '關閉' }).click()
    await page.getByRole('button', { name: '不選了' }).click(); await page.locator('.time-grab').first().waitFor({ state: 'detached' })
    // 橫條在畫面外的那一列，按住再滑不會改到它。
    await bar.tap()
    await page.getByRole('button', { name: '週', exact: true }).click(); await page.waitForTimeout(300)
    expect((await bar.boundingBox())!.x).toBeLessThan(390)
    const far = (await page.locator('.time-row[aria-label="驗收"] .time-track').boundingBox())!.y + 18, before = await world.pool.query('select * from "搬遷" order by 1')
    await fingerDrag(page, [330, far], [150, far]); await page.waitForTimeout(400)
    expect((await world.pool.query('select * from "搬遷" order by 1')).rows).toEqual(before.rows)
    // 一次改好幾件。
    await page.getByRole('button', { name: '挑幾件延後或提前' }).click()
    const later = page.getByRole('button', { name: '「打包」延後一天' }), sooner = page.getByRole('button', { name: '「驗收」提前一天' })
    await later.click(); await later.click(); await sooner.click()
    // 提前的那件直接打天數，方向不變。
    await page.getByRole('button', { name: /「簽約」不變/ }).click(); await page.keyboard.type('12'); await page.getByText('延後 12 天').or(page.getByLabel('「簽約」延後幾天')).first().waitFor()
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await page.keyboard.press('Enter')
    await page.getByText('改成 01/06 到 01/10').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-many.png` })
    await page.getByRole('button', { name: '儲存這 2 件' }).click()
    await page.getByText('已改好 2 件的日期').waitFor()
    expect((await world.pool.query(`select "開始日"::text as d from "搬遷" where "項目" in ('打包', '驗收') order by 1`)).rows.map((r) => r.d)).toEqual(['2027-01-06', '2027-01-17'])
  } finally { await page.context().close(); await world.close() }
})

test('同一個月裡有的只填了一半：並排比只算填齊的，整個月都沒填齊的寫明，不拿來比', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '部門費用', fields: ['項目', '月份', '部門', '預算', '實際支出'], kinds: ['text', 'date', 'select', 'number', 'number'],
    rows: [['a', '2026/01/01', '總務', '1000', '900'], ['b', '2026/01/01', '資訊', '1000', '950'], ['c', '2026/02/01', '總務', '500', ''], ['d', '2026/02/01', '資訊', '', '1700'], ['e', '2026/03/01', '總務', '300', '']] })
  await world.call('POST', '/tables/部門費用/views', { kind: 'chart', name: '每月比', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '月份', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '預算' }, also: ['實際支出'] } } })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('部門費用', { exact: true }).click()
    await page.getByRole('button', { name: '每月比', exact: true }).click()
    // 二月的預算是總務的、實際是資訊的；兩個相減會說成多花，結論就反了。
    await page.getByText('「實際支出」比「預算」少 150（是「預算」的 93%）。「預算」合計 2,000，「實際支出」合計 1,850').waitFor()
    await page.getByText('「2026/02」還不能比：「d」沒填「預算」，「c」沒填「實際支出」。').waitFor()
    expect(await page.locator('g[data-pale]').count()).toBe(1)
    expect(await page.locator('.compared').innerText()).not.toContain('最多的是')
    await page.locator('table.numbers tbody tr').first().waitFor()
    const cells = (await page.locator('table.numbers tbody tr').allInnerTexts()).map((t) => t.split(/\s+/))
    expect(cells[1]).toEqual(['2026/02（還沒填齊）', '500', '1,700', '－', '－'])
    expect((await page.locator('table.numbers tfoot').innerText()).split(/\s+/)).toEqual(expect.arrayContaining(['2,000', '1,850', '-150']))
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-uneven.png` })
    await page.getByRole('button', { name: '對照表', exact: true }).click()
    expect(await page.locator('.cross tr.sum').innerText()).toMatch(/2,000\s+1,850/)
  } finally { await page.context().close(); await world.close() }
})

test('甘特圖連動時同事剛改過日期就先不改，說明後可以再存一次；完成日不能比開始日早', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const fields = [{ name: '開始', kind: 'date' }, { name: '結束', kind: 'date' }]
  await world.call('POST', '/tables', { name: '工作表' })
  for (const f of fields) await world.call('POST', '/tables/工作表/fields', f)
  await world.call('POST', '/tables/工作表/fields', { name: '等', kind: 'links', linkTable: '工作表' })
  const ids: string[] = []
  for (const [n, s, e, x] of [['甲', '2026-12-28', '2026-12-30', null], ['乙', '2026-12-31', '2027-01-04', 0], ['丙', '2027-01-05', '2027-01-06', 1]] as const) ids.push((await world.call('POST', '/tables/工作表/rows', { values: { 名稱: n, 開始: s, 結束: e, 等: x === null ? null : ids[x]! } }) as { id: string }).id)
  await world.call('POST', '/tables/工作表/views', { kind: 'timeline', name: '時程', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '開始', timeline: { end: '結束', wait: '等' } } })
  const days = async () => (await world.pool.query(`select "名稱" || ' ' || "開始" || ' ' || "結束" as d from "工作表" order by "開始"`)).rows.map((r) => r.d)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('工作表', { exact: true }).click()
    await view(page, '時程')
    const card = page.locator('.bar-card')
    await page.locator('.time-bar button[aria-label^="甲，"]').click(); await card.waitFor()
    await world.call('POST', '/tables/工作表/changes', { update: [{ id: ids[2], values: { 開始: '2027-02-01', 結束: '2027-02-02' } }] })
    const last = card.getByLabel('結束')
    await last.fill('2026/12/01'); await card.locator('header').click(); await card.getByRole('button', { name: '儲存' }).click()
    await card.getByText('「結束」2026/12/01 比「開始」2026/12/28 早').waitFor()
    await last.fill('2027/01/10'); await card.locator('header').click(); await card.getByRole('button', { name: '儲存' }).click()
    await card.getByText(/還沒改。同事剛改了「丙」（現在是 2027\/02\/01 到 2027\/02\/02/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stale.png` })
    expect(await days()).toEqual(['甲 2026-12-28 2026-12-30', '乙 2026-12-31 2027-01-04', '丙 2027-02-01 2027-02-02'])
    // 剛填的還在，再按一次就存。丙已經排在後面，不用動。
    await card.getByRole('button', { name: '儲存' }).click(); await card.waitFor({ state: 'detached' })
    await expect.poll(days).toEqual(['甲 2026-12-28 2027-01-10', '乙 2027-01-11 2027-01-15', '丙 2027-02-01 2027-02-02'])
  } finally { await page.context().close(); await world.close() }
})

test('甘特圖連動後落在週末的，按一下改排到平日，工作天數不變，也能復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '工作表' })
  for (const f of [{ name: '開始', kind: 'date' }, { name: '結束', kind: 'date' }]) await world.call('POST', '/tables/工作表/fields', f)
  await world.call('POST', '/tables/工作表/fields', { name: '等', kind: 'links', linkTable: '工作表' })
  const ids: string[] = []
  for (const [n, s, e, x] of [['甲', '2026-12-28', '2026-12-30', null], ['乙', '2026-12-31', '2027-01-04', 0], ['丙', '2027-01-05', '2027-01-06', 1], ['丁', '2027-01-09', '2027-01-09', null]] as const) ids.push((await world.call('POST', '/tables/工作表/rows', { values: { 名稱: n, 開始: s, 結束: e, 等: x === null ? null : ids[x]! } }) as { id: string }).id)
  await world.call('POST', '/tables/工作表/views', { kind: 'timeline', name: '時程', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '開始', timeline: { end: '結束', wait: '等' } } })
  const days = async () => (await world.pool.query(`select "名稱" || ' ' || to_char("開始", 'MM-DD') || ' ' || to_char("結束", 'MM-DD') as d from "工作表" order by id`)).rows.map((r) => r.d)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('工作表', { exact: true }).click()
    await view(page, '時程')
    const card = page.locator('.bar-card')
    await page.locator('.time-bar button[aria-label^="甲，"]').click(); await card.waitFor()
    await card.getByText('12/28（一）到 12/30（三），3 天', { exact: true }).waitFor()
    await card.getByLabel('結束').fill('2027/01/03'); await card.locator('header').click()
    await card.getByText('12/28（一）到 1/3（日），7 天，平日 5 天').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-card.png` })
    await card.getByRole('button', { name: '儲存' }).click()
    await expect.poll(days).toEqual(['甲 12-28 01-03', '乙 01-04 01-08', '丙 01-09 01-10', '丁 01-09 01-09'])
    await page.getByRole('button', { name: '改排到平日' }).click()
    // 乙原本是四、五、一共三個平日；自己排在週六的丁不動。
    await expect.poll(days).toEqual(['甲 12-28 01-03', '乙 01-04 01-06', '丙 01-07 01-08', '丁 01-09 01-09'])
    await page.getByText('已把「乙、丙」改排到平日').waitFor()
    await page.getByRole('button', { name: /復原/ }).first().click()
    await expect.poll(days).toEqual(['甲 12-28 01-03', '乙 01-04 01-08', '丙 01-09 01-10', '丁 01-09 01-09'])
  } finally { await page.context().close(); await world.close() }
})

test('手機往下捲時收起搜尋與篩選，正在看的那一筆不會跳；往上捲就放回來', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機日曆：改期與排日期')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('裝修工作', { exact: true }).first().click()
    const search = page.getByLabel('搜尋這張表'), card = page.locator('.card', { hasText: '監視器增設' }), name = page.getByRole('heading', { name: '裝修工作' })
    await card.waitFor()
    const wheel = async (dy: number) => { await page.mouse.move(190, 500); await page.mouse.wheel(0, dy) }
    await card.scrollIntoViewIfNeeded(); await wheel(200)
    await search.waitFor({ state: 'hidden' })
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tuck.png` })
    expect(await name.isVisible()).toBe(true)
    // 放回來時，那一筆留在原來的地方。
    await wheel(-60); await page.waitForTimeout(60)
    const y = (await card.boundingBox())!.y
    await search.waitFor()
    expect(Math.abs((await card.boundingBox())!.y - y)).toBeLessThan(3)
    await wheel(300); await search.waitFor({ state: 'hidden' })
    await wheel(-5000); await search.waitFor()
    // 日曆也一樣，月底和還沒有日期的一起看得到。
    await view(page, '施工日曆')
    await page.getByRole('button', { name: '還有 2 筆沒有日期' }).waitFor()
    await wheel(2000); await search.waitFor({ state: 'hidden' })
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tuck2.png` })
  } finally { await page.context().close(); await world.close() }
})

test('看板上拖卡片時，剛被同事改過的不會蓋掉，再做一次才改', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機日曆：改期與排日期')!.before!(world.call, world.pool)
  await world.call('POST', '/tables/裝修工作/views', { kind: 'kanban', name: '進度看板', config: { ...emptyConfig(), by: '進度' } })
  const page = await world.open(browser)
  const one = async () => (await world.pool.query(`select id::text, "進度" as s, "預計日期"::text as d from "裝修工作" where "工作" = '冷氣清洗'`)).rows[0]!
  const { id } = await one()
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('裝修工作', { exact: true }).click()
    await view(page, '進度看板')
    const card = page.locator('.kanban .card', { hasText: '冷氣清洗' }), column = page.locator('section[aria-label="待驗收"]')
    await card.waitFor()
    await world.call('POST', '/tables/裝修工作/changes', { update: [{ id, values: { 進度: '完成' } }] })
    await card.dragTo(column)
    await page.getByText('還沒改。「冷氣清洗」剛被同事改過，畫面已經換成最新的').waitFor()
    expect((await one()).s).toBe('完成')
    await page.waitForTimeout(500)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-over.png` })
    await card.dragTo(column)
    await expect.poll(async () => (await one()).s).toBe('待驗收')
  } finally { await page.context().close(); await world.close() }
})

test('手機上內容只多出一點點時也捲得下去，不會彈回最上面', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機甘特圖：一次改好幾件')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    // 畫面剛好差一點放不下。
    const { width, height } = page.viewportSize()!; await page.setViewportSize({ width, height: height - 76 })
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('搬遷', { exact: true }).first().click()
    await view(page, '時程')
    const last = page.locator('.time-row[aria-label="啟用典禮"]')
    await last.waitFor()
    const bottom = async () => { const b = (await last.boundingBox())!; return b.y + b.height }, edge = (await page.locator('.bottombar').boundingBox())!.y
    expect(await bottom()).toBeGreaterThan(edge)
    await page.mouse.move(200, 500); await page.mouse.wheel(0, 400); await page.waitForTimeout(500)
    expect(await bottom()).toBeLessThanOrEqual(edge + 1)
  } finally { await page.context().close(); await world.close() }
})

test('手機日曆上點空白的日子就能新增，換頁回來還在同一個月', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機建日曆：從頭到開始用')!.before!(world.call, world.pool)
  await world.call('POST', '/tables/搬遷工作/views', { kind: 'calendar', name: '搬遷日曆', config: { ...emptyConfig(), by: '開始日', timeline: { end: '結束日', color: '負責人' } } })
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('搬遷工作', { exact: true }).first().click()
    await view(page, '搬遷日曆')
    await page.getByRole('heading', { name: '2026 年 12 月' }).waitFor()
    // 設定收起來，月曆一進來就看得到。
    expect(await page.getByLabel('一次看幾個月').count()).toBe(0)
    await page.getByRole('button', { name: '下個月' }).click()
    await page.getByRole('heading', { name: '2027 年 1 月' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-calendar.png` })
    // 往下捲以後，還看得到是哪個月。
    await page.locator('.calendar').evaluate((e) => { e.scrollTop = e.scrollHeight })
    const [title, box] = [(await page.getByRole('heading', { name: '2027 年 1 月' }).boundingBox())!, (await page.locator('.calendar').boundingBox())!]
    expect(title.y).toBeGreaterThanOrEqual(box.y)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-calendar-down.png` })
    await page.locator('[data-day="2027-01-18"]').click()
    await page.locator('.panel').getByLabel(/工作/).first().fill('舊辦公室清潔')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-calendar-add.png` })
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await page.locator('[data-day="2027-01-18"] .span').waitFor()
    expect((await world.pool.query(`select "開始日"::text as a, "結束日"::text as b from public."搬遷工作" where "工作" = '舊辦公室清潔'`)).rows).toEqual([{ a: '2027-01-18', b: '2027-01-18' }])
    await view(page, '全部資料')
    await view(page, '搬遷日曆')
    await page.getByRole('heading', { name: '2027 年 1 月' }).waitFor()
  } finally { await page.close() }
})

test('手機甘特圖：依負責人分列時每一件都有名字；改開始日，結束日跟著走', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機建甘特圖：從頭到開始用')!.before!(world.call, world.pool)
  await world.call('POST', '/tables/搬遷工作/views', { kind: 'timeline', name: '搬遷進度', config: { ...emptyConfig(), by: '開始日', timeline: { end: '結束日', lane: '負責人', color: '狀態' } } })
  const page = await world.open(browser, { phone: true })
  const dates = async () => (await world.pool.query(`select "開始日"::text as a, "結束日"::text as b from public."搬遷工作" where "工作" = '網路安裝'`)).rows[0]
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('搬遷工作', { exact: true }).first().click()
    await view(page, '搬遷進度')
    for (const name of ['找搬家公司', '簽約', '打包', '搬運', '網路安裝', '驗收']) await page.locator('.time-name, .time-bar .ellipsis', { hasText: name }).first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gantt.png` })
    const set = (label: string, day: string) => page.locator('.bar-card').getByLabel(label, { exact: true }).fill(day)
    await page.locator('.time-bar > button[aria-label^="網路安裝"]').tap()
    await page.getByRole('button', { name: '改內容', exact: true }).tap()
    await set('開始日', '2027-01-11')
    await page.getByText('「結束日」跟著延後 2 天。').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gantt-card.png` })
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await expect.poll(dates).toEqual({ a: '2027-01-11', b: '2027-01-14' })
    // 不想跟著動時按一下就好。
    await page.locator('.time-grab:not([data-side])').tap()
    await set('開始日', '2027-01-12')
    await page.getByRole('button', { name: '「結束日」不要動' }).click()
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await expect.poll(dates).toEqual({ a: '2027-01-12', b: '2027-01-14' })
    // 沒填狀態的是灰色，顏色說明也寫出來。
    await world.pool.query(`update public."搬遷工作" set "狀態" = null where "工作" = '搬運'`)
    await page.reload()
    await page.getByText('沒填「狀態」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gantt-blank.png` })
  } finally { await page.close() }
})

test('過期的標成紅色時，做完的先幫他排除，不想要可以拿掉', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    await (await idea(page, '過期的標成紅色')).click()
    const also = page.locator('dialog[open] .also')
    expect(await also.getByLabel('欄位').inputValue()).toBe('狀態')
    expect(await also.getByLabel('條件', { exact: true }).inputValue()).toBe('isNot')
    expect(await also.locator('select, input').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value))).toContain('已完成')
    await page.getByRole('button', { name: '移除這個條件' }).click()
    await also.waitFor({ state: 'detached' })
  } finally { await page.context().close(); await world.close() }
})

test('手機上色：好幾個條件都符合才上色，接著先備好快到期的，改了資料顏色就跟著變', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機上色：過期沒處理的標紅')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('合約清單', { exact: true }).first().click()
    await page.getByRole('button', { name: '過期的標成紅色' }).click()
    const box = page.locator('dialog[open]')
    await box.getByText('現在有 4 筆會上色').waitFor()
    await box.getByRole('button', { name: '＋ 而且還要符合…' }).click()
    // 先選好「處理狀態」，挑一個就好。
    expect(await box.locator('.also').getByLabel('欄位').inputValue()).toBe('處理狀態')
    await box.locator('.also').getByRole('combobox').last().click()
    await page.locator('.choices').getByText('待處理', { exact: true }).click(); await page.locator('.choices').getByRole('button', { name: '選好了' }).click()
    await box.getByText('現在有 2 筆會上色').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-mark.png` })
    await box.getByRole('button', { name: '＋ 再加一個顏色' }).click()
    await box.getByText('現在有 2 筆會上色，另外 2 筆已經是上面的顏色').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-mark2.png` })
    await box.getByRole('button', { name: '儲存' }).click()
    await box.waitFor({ state: 'detached' })
    const hue = (name: string) => page.locator('[data-mark]').filter({ hasText: name }).first().getAttribute('data-hue')
    await expect.poll(() => hue('影印機租約')).toBe('7')
    expect(await hue('電梯保養')).toBe('1')
    expect(await page.locator('[data-mark]').filter({ hasText: '保全服務' }).count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-marked.png` })
  } finally { await page.context().close(); await world.close() }
})

test('打了字沒勾就按「選好了」：剛好有就選起來，沒有就留著字說還沒挑', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.field-choices').getByRole('button', { name: '狀態' }).click()
    const typed = page.locator('.popover').getByRole('combobox').last(), list = page.locator('.choices'), done = list.getByRole('button', { name: '選好了' })
    await typed.click()
    // 只打一部分、或根本沒有的，字都留著，不會當成沒選。
    await typed.fill('中'); await done.click()
    await list.getByText('「中」還沒挑好，請點下面一個').waitFor()
    await typed.fill('沒有這種'); await done.click()
    await list.getByRole('alert').getByText('「沒有這種」').waitFor()
    expect(await typed.inputValue()).toBe('沒有這種')
    await typed.fill('進行中'); await done.click()
    await list.waitFor({ state: 'detached' })
    await page.getByText('共 3 筆').waitFor()
    // 已經選的再打一次，不會變成取消；接著多選一個，兩個都在。
    await typed.click(); await typed.fill('進行中'); await done.click(); await list.waitFor({ state: 'detached' })
    await typed.click(); await typed.fill('暫停'); await done.click(); await list.waitFor({ state: 'detached' })
    await page.getByText('共 4 筆').waitFor()
  } finally { await page.context().close(); await world.close() }
})

test('手機整理清單：篩選直接勾好幾個，點條件的文字是打開來改，數字先排大的', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機整理清單：各部門還沒到貨多少錢')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('採購清單', { exact: true }).first().click()
    await page.getByRole('button', { name: '篩選' }).click()
    await page.locator('.field-choices').getByRole('button', { name: '到貨狀態' }).click()
    const pick = (o: string) => page.locator('.choices').getByText(o, { exact: true }).click()
    await pick('已下單'); await pick('部分到貨')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tick.png` })
    await page.locator('.choices').getByRole('button', { name: '選好了' }).click()
    await page.getByText('共 17 筆').waitFor()
    // 點文字是打開來改，不會拿掉；勾掉一個就剩一種。
    await page.getByRole('button', { name: '到貨狀態：已下單 或 部分到貨' }).click()
    await page.locator('.popover').getByRole('combobox').last().click(); await page.locator('.choices li', { hasText: '部分到貨' }).click()
    await page.locator('.choices').getByRole('button', { name: '選好了' }).click()
    await page.getByRole('button', { name: '到貨狀態：已下單', exact: true }).waitFor()
    await page.getByRole('button', { name: /^排序、|其他工具/ }).click(); await page.getByRole('button', { name: '排序' }).click()
    await page.locator('.field-choices').getByRole('button', { name: '金額' }).click()
    expect(await page.getByLabel('方向').inputValue()).toBe('true')
    // 分組後，每一組的合計先列在一起，大的在前；存好後說大家在哪裡看，也能複製連結。
    await page.getByRole('button', { name: '分組' }).click(); await page.locator('.field-choices').getByRole('button', { name: '部門' }).click()
    await page.locator('.group-sums').waitFor()
    const sums = (await page.locator('.group-sums b').allInnerTexts()).map((t) => Number(t.replaceAll(',', '')))
    expect(sums).toHaveLength(4); expect(sums).toEqual(sums.toSorted((a, b) => b - a))
    expect(await page.locator('.card-group .group-label .ellipsis').allInnerTexts()).toEqual(await page.locator('.group-sums .ellipsis').allInnerTexts())
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sums.png` })
    await page.getByRole('button', { name: '把這個畫面存起來' }).click(); await page.keyboard.type('還沒到貨'); await page.getByRole('button', { name: '儲存', exact: true }).click()
    await page.getByText('大家打開「採購清單」，按「還沒到貨」就看得到').waitFor(); await page.locator('.toast').getByRole('button', { name: '複製連結' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-saved.png` })
  } finally { await page.context().close(); await world.close() }
})

test('手機建圖庫：先挑好卡片上放什麼、只放可借的，沒有照片的寫清楚', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機建圖庫：做一份借用型錄')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('可借設備', { exact: true }).first().click()
    await page.getByRole('button', { name: '做成圖庫，看照片找' }).click()
    await page.keyboard.type('借用型錄')
    await page.getByLabel('採購金額').uncheck()
    await page.getByLabel('放哪些').selectOption('可借')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gallery-new.png` })
    await page.getByRole('button', { name: '建立圖庫' }).click()
    const card = (name: string) => page.locator('.gallery .card').filter({ hasText: name })
    await card('投影機').waitFor()
    expect(await page.locator('.gallery .card').count()).toBe(10)
    expect(await card('投影機').innerText()).toContain('存放地點')
    expect(await card('投影機').innerText()).not.toContain('採購金額')
    expect(await card('白板').innerText()).toContain('還沒有照片')
    await card('麥克風').scrollIntoViewIfNeeded()
    await expect.poll(() => card('麥克風').innerText()).toContain('圖片打不開')
    // 電腦上，沒有照片的留同樣高的位置，同一排的卡片與名稱才會對齊。
    const small = page.viewportSize()!
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('.gallery .photo[data-vacant]').first().waitFor()
    const uneven = await page.locator('.gallery li').evaluateAll((all) => {
      const at = all.map((li) => ({ top: Math.round(li.getBoundingClientRect().top), tall: li.querySelector('.card')!.getBoundingClientRect().height, name: li.querySelector('strong')!.getBoundingClientRect().top }))
      return at.filter((a) => at.some((b) => b.top === a.top && (Math.abs(a.tall - b.tall) > 1 || Math.abs(a.name - b.name) > 1))).length
    })
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gallery-wide.png` })
    expect(uneven).toBe(0)
    await page.setViewportSize(small)
    // 補照片的人一按就只看缺的；貼上網址就看到照片，新增的先填好「可借」。
    await page.getByText('2 筆還沒有照片').waitFor()
    await page.getByRole('button', { name: '只看這些' }).click()
    await expect.poll(() => page.locator('.gallery .card').count()).toBe(2)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gallery-none.png` })
    await page.getByRole('button', { name: '看全部' }).click()
    await expect.poll(() => page.locator('.gallery .card').count()).toBe(10)
    await page.getByRole('button', { name: '＋ 新增一筆' }).click()
    await page.locator('.panel').getByRole('button', { name: '可借', pressed: true }).waitFor()
    await page.locator('.panel').getByLabel('照片').fill('https://photos.tabloom.example/item-13.svg')
    await page.locator('.panel .peek').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gallery-add.png` })
    await page.locator('.panel').getByLabel('名稱').fill('熱風槍')
    await page.locator('.panel').getByRole('button', { name: /^(新增|儲存)$/ }).click()
    await card('熱風槍').waitFor()
    // 建好以後，不必打開「其他工具」就能改卡片上放什麼。
    await page.getByRole('button', { name: '卡片上放什麼' }).click()
    await page.locator('.popover').getByLabel('採購金額').check()
    await expect.poll(() => card('投影機').innerText()).toContain('採購金額')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gallery.png` })
  } finally { await page.context().close(); await world.close() }
})

test('手機做表單：自己填的欄位先不勾，名稱直接打，改完回到新的表單，也能直接邀請同事', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機做表單：讓同事自己報修')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('報修紀錄', { exact: true }).first().click()
    await page.getByText('＋ 圖表、日曆…').click()
    // 不用捲就看得到「表單」。
    const box = (await page.locator('.layouts').getByText('表單', { exact: true }).boundingBox())!, menu = (await page.locator('.layouts').boundingBox())!
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-menu.png` })
    expect(box.y + box.height).toBeLessThanOrEqual(menu.y + menu.height)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '做成表單請同事填' }).click()
    await page.keyboard.type('我要報修')
    expect(await page.getByLabel('表單名稱').inputValue()).toBe('我要報修')
    for (const name of ['處理狀態', '處理人', '完成日']) expect(await page.getByLabel(name, { exact: true }).isChecked()).toBe(false)
    for (const name of ['設備', '地點', '問題', '報修人', '希望日期']) expect(await page.getByLabel(name, { exact: true }).isChecked()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-form.png` })
    await page.getByLabel('希望日期', { exact: true }).uncheck()
    await page.getByRole('button', { name: '建立表單' }).click()
    await page.locator('.form-sheet').getByLabel(/^設備/).fill('飲水機')
    await page.getByRole('button', { name: '送出' }).click()
    await page.getByRole('heading', { name: '已送出' }).waitFor()
    await page.getByRole('button', { name: '修改表單' }).click()
    await page.getByLabel('希望日期', { exact: true }).check()
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await page.getByText('表單改好了').waitFor()
    await page.locator('.form-sheet').getByLabel(/^希望日期/).waitFor()
    await page.getByRole('button', { name: '請同事填寫' }).click()
    await page.getByText('還沒有同事可以填').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-share.png` })
    // 連結沒有 %，重新打開就是這份表單。
    const url = await page.getByLabel('表單的連結').inputValue()
    expect(url).not.toContain('%')
    await page.getByRole('button', { name: '邀請同事來填' }).click()
    await page.getByRole('heading', { name: /邀請同事使用/ }).waitFor()
    expect(await page.getByLabel(/對方可以做什麼/).inputValue()).toBe('edit')
    await page.goto('about:blank'); await page.goto(url)
    await page.locator('.form-sheet').getByLabel(/^希望日期/).waitFor()
    await page.goto('about:blank'); await page.goto(`${url}x`)
    await page.getByText('打不開這個連結').waitFor()
  } finally { await page.close() }
})

test('表單開放給每個同事填：沒受邀的人登入就能填，只看得到這一份', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '報修紀錄', fields: [{ name: '設備', kind: 'text' }, { name: '問題', kind: 'longtext' }, { name: '急不急', kind: 'select', options: ['今天就要', '這週內'] }, { name: '處理狀態', kind: 'select', options: ['待處理', '已完成'] }] })
  await world.call('POST', '/tables/報修紀錄/rows', { values: { 設備: '別人報的機器' } })
  const page = await world.open(browser, { phone: true })
  const shot = async (p: typeof page, name: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('報修紀錄', { exact: true }).first().click()
    await page.getByRole('button', { name: '做成表單請同事填' }).click()
    await page.keyboard.type('我要報修')
    await page.getByRole('button', { name: '建立表單' }).click()
    await page.getByRole('button', { name: '請同事填寫' }).click()
    const url = await page.getByLabel('表單的連結').inputValue()
    const guest = await world.open(browser, { as: 'guest', phone: true })
    guest.setDefaultTimeout(5000)
    await guest.goto('about:blank'); await guest.goto(url)
    await guest.getByText('打不開這個連結').waitFor()
    await page.getByLabel(/每個有 tabloom 帳號的人/).check()
    await page.getByText('還沒有同事可以填').waitFor({ state: 'detached' })
    await page.waitForTimeout(200)
    await shot(page, 'who')
    await guest.goto('about:blank'); await guest.goto(url)
    await guest.getByLabel(/^設備/).fill('飲水機')
    await shot(guest, 'guest')
    expect(await guest.getByText('處理狀態').count() + await guest.getByText('報修紀錄').count() + await guest.getByText('所有表格').count()).toBe(0)
    // 填到一半重新整理，內容還在；送出後就不留。
    await guest.reload()
    expect(await guest.getByLabel(/^設備/).inputValue()).toBe('飲水機')
    await guest.getByRole('button', { name: '送出' }).click()
    await guest.getByText('已經收到你填的內容').waitFor()
    await shot(guest, 'sent')
    await guest.reload()
    expect(await guest.getByLabel(/^設備/).inputValue()).toBe('')
    await guest.getByLabel(/^設備/).waitFor()
    await page.getByRole('button', { name: '關閉', exact: true }).click()
    await view(page, '全部資料')
    await page.getByText('飲水機').first().click()
    await page.getByText(/^誰改過這筆資料/).click()
    await page.getByText(/guest@example.com/).first().waitFor()
    await shot(page, 'history')
    // 只能看的成員也能填；自己還有別的資料可以看。
    const viewer = await world.open(browser, { as: 'view' })
    viewer.setDefaultTimeout(5000)
    await viewer.goto('about:blank'); await viewer.goto(url)
    await viewer.getByLabel(/^設備/).fill('印表機')
    await viewer.getByRole('button', { name: '送出' }).click()
    await viewer.getByText('已經收到你填的內容').waitFor()
    expect((await world.pool.query('select "設備" from "報修紀錄" order by id')).rows.map((r) => r.設備)).toEqual(['別人報的機器', '飲水機', '印表機'])
  } finally { await world.close() }
})

test('開放表單時，擋住的那一題按一下就拿掉，並說之後在哪裡看是誰填的', { timeout: 30_000 }, async () => {
  const world = await newWorld({ oidc: { issuer: 'https://sso.tabloom.example', clientId: 'x', clientSecret: 'x' } })
  await EDITING.find((t) => t.id === '手機開放表單：不想一個一個邀請')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('報修紀錄', { exact: true }).first().click()
    await view(page, '我要報修')
    await page.getByRole('button', { name: '請同事填寫' }).click()
    await page.getByLabel(/每個同事，用公司帳號登入就能填/).check({ force: true }).catch(() => {})
    await page.getByText(/還不能開放。「設備」/).waitFor()
    expect(await page.getByLabel(/只有受邀的同事/).isChecked()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-blocked.png` })
    await page.getByRole('button', { name: '不問「設備」，開放給每個同事' }).click()
    await page.getByText('已經不問「設備」，其他題目都還在').waitFor(); await page.getByText(/是誰填的會記下來/).waitFor()
    expect(await page.getByLabel(/每個同事，用公司帳號登入就能填/).isChecked()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-opened.png` })
    const { rows: [v] } = await world.pool.query(`select config from tabloom.views where name = '我要報修'`)
    expect([v.config.anyone.map((a: { name: string }) => a.name), v.config.form.fields]).toEqual([['問題', '地點', '急不急'], ['問題', '地點', '急不急']])
    // 同事後來加的題目，管理者同意後才給沒受邀的人看。
    await world.pool.query(`update tabloom.views set config = jsonb_set(config, '{anyone}', (config -> 'anyone') - 1) where name = '我要報修'`)
    await page.reload()
    await page.getByText(/「地點」有新的內容，還沒受邀的同事看不到/).waitFor()
    await page.getByRole('button', { name: '請同事填寫' }).click()
    await page.getByText(/「地點」是開放之後才加的/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-late.png` })
    await page.getByRole('button', { name: '也給同事看' }).click()
    await page.getByText(/「地點」是開放之後才加的/).waitFor({ state: 'detached' })
  } finally { await page.close(); await world.close() }
})

test('手機看板欄位多時，上面列出每一欄有幾件，點了就跳過去', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機看板：現場更新進度')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('裝修工作', { exact: true }).first().click()
    await view(page, '進度看板')
    const columns = page.getByRole('navigation', { name: '跳到哪一欄' })
    await columns.getByRole('button', { name: '待驗收 2' }).waitFor()
    const x = async () => (await page.locator('[data-column=":待驗收"]').boundingBox())!.x
    const width = page.viewportSize()!.width
    expect(await x()).toBeGreaterThan(width)
    await columns.getByRole('button', { name: '待驗收 2' }).click()
    await expect.poll(x).toBeLessThan(width / 2)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-columns.png` })
    // 點日期就跳出系統的日期選單；存好後說出哪一筆、改成什麼。
    await page.evaluate(() => { HTMLInputElement.prototype.showPicker = function () { (window as { opened?: string }).opened = this.type } })
    await page.locator('[data-column=":待驗收"] li', { hasText: '會議室隔音' }).locator('.card').click()
    await page.locator('.panel').getByLabel('預計日期').click()
    expect(await page.evaluate(() => (window as { opened?: string }).opened)).toBe('date')
    await page.locator('.panel').getByLabel('預計日期').fill('2027/1/8'); await page.getByRole('button', { name: '儲存', exact: true }).click()
    await page.getByText('已儲存「會議室隔音」：「預計日期」改成 2027/01/08').waitFor()
    await page.locator('[data-column=":待驗收"] li', { hasText: '門禁更換' }).locator('select.move-to').selectOption({ label: '完成' })
    await columns.getByRole('button', { name: '待驗收 1' }).waitFor(); await columns.getByRole('button', { name: '完成 2' }).waitFor()
    // 把卡片拖到上面那一排欄名上放開，也會移過去。
    const card = (await page.locator('[data-column=":待驗收"] li strong').first().boundingBox())!, tab = (await columns.getByRole('button', { name: '完成 2' }).boundingBox())!
    await fingerDrag(page, [card.x + 20, card.y + 8], [tab.x + tab.width / 2, tab.y + tab.height / 2])
    await columns.getByRole('button', { name: '完成 3' }).waitFor()
  } finally { await page.context().close(); await world.close() }
})

test('手機上建看板：建議看得到「看板」，先照進度分，名稱直接打，沒填的日期會寫出來', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機建看板：從頭到開始用')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('裝修工作', { exact: true }).first().click()
    const chip = page.getByRole('button', { name: '排成「進度」看板' })
    await chip.waitFor()
    // 整顆都要在畫面裡，不能只看到一半。
    const box = (await chip.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    await page.getByText('＋ 圖表、日曆…').click()
    await page.locator('.layouts').getByText('看板', { exact: true }).click()
    expect(await page.getByLabel('照什麼分欄').inputValue()).toBe('進度')
    await page.keyboard.type('工地看板')
    expect(await page.getByLabel('名稱', { exact: true }).inputValue()).toBe('工地看板')
    await page.getByRole('button', { name: '建立看板' }).click()
    const column = page.locator('section[data-column=":待排程"]')
    await column.getByRole('button', { name: '＋ 新增' }).click()
    await page.locator('.panel input[type=text], .panel textarea, .panel input:not([type])').first().fill('陽台防水')
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await column.locator('li', { hasText: '陽台防水' }).getByText('還沒填').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-kanban.png` })
  } finally { await page.close() }
})

test('手機上在看板卡片下方選要移到哪一欄，也能復原', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：交維修月報')!.before!(world.call, world.pool)
  await world.call('POST', '/tables/維修紀錄/views', { kind: 'kanban', name: '看板', config: { ...emptyConfig(), by: '狀態' } })
  const open = async () => Number((await world.pool.query(`select count(*) as n from public."維修紀錄" where "狀態" = '處理中'`)).rows[0].n)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('維修紀錄', { exact: true }).first().click()
    await view(page, '看板')
    const was = await open()
    // 上面列出每一欄有幾筆，欄位夠多才列；這裡只有兩欄。
    expect(await page.locator('.columns').count()).toBe(0)
    // 按住卡片拖到旁邊那一欄；放開不會打開那一筆。還沒按夠久就滑動，只是捲動。
    const first = page.locator('section[data-column=":完成"] li').first()
    await first.waitFor()
    const at = (await first.boundingBox())!, from: [number, number] = [at.x + 60, at.y + 30], others = page.viewportSize()!.width - 12
    await fingerDrag(page, from, [others, from[1] + 40], { hold: 40 })
    expect(await open()).toBe(was)
    await page.locator('.kanban').evaluate((e) => { e.scrollLeft = 0 })
    // 拖到邊緣會自動往旁邊捲，停久一點就到得了看不見的那一欄。
    const [a, b] = [(await first.boundingBox())!, (await page.locator('section[data-column=":處理中"]').boundingBox())!]
    await fingerDrag(page, [a.x + 60, a.y + 30], [b.x > a.x ? others : 12, a.y + 60], { stay: 500 })
    await expect.poll(open).toBe(was + 1)
    expect(await page.locator('[role=dialog], .panel').count()).toBe(0)
    await page.getByRole('button', { name: '復原' }).click()
    await expect.poll(open).toBe(was)
    // 各欄分別載入，先出現的可能就是「處理中」那一欄的卡片，那裡沒有這個選項。
    await page.locator('select.move-to', { has: page.locator('option', { hasText: '處理中' }) }).first().selectOption({ label: '處理中' })
    await expect.poll(open).toBe(was + 1)
    await page.getByRole('button', { name: '復原' }).click()
    await expect.poll(open).toBe(was)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('報告的數字也和去年同月比，圖可以附數字、選時間；改過的圖另外存仍然是圖', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const rows = [['2025/12/03', '一樓', '500'], ['2026/11/05', '一樓', '300'], ['2026/12/02', '倉庫', '900']]
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '報修', fields: ['日期', '地點', '費用'], kinds: ['date', 'select', 'number'], rows })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('報修', { exact: true }).click()
    await page.getByText('＋ 圖表、日曆…').click()
    await page.locator('.layouts').getByText('報告', { exact: true }).click()
    await page.getByRole('button', { name: '建立報告' }).click()
    const card = page.locator('.tile-number').first()
    await card.getByText(/比上個月多 600/).waitFor()
    await card.getByText(/比去年 12 月多 400/).waitFor()
    // 「各地點」預設只算今年，去年的 500 不會混進來。
    const place = page.getByRole('region', { name: '各地點費用' })
    await place.getByText('只算今年（2026）。').waitFor()
    await place.getByRole('button', { name: /的選項$/ }).click()
    await page.getByText('在圖下面列出數字').click()
    await place.locator('.numbers tfoot').getByText('1,200').waitFor()
    await place.getByRole('button', { name: /的選項$/ }).click()
    await page.getByText('改標題或時間').click()
    await page.getByLabel('算哪段時間').selectOption({ label: '全部時間' })
    await page.getByRole('button', { name: '儲存' }).click()
    await place.locator('.numbers tfoot').getByText('1,700').waitFor()

    await view(page, '各地點費用')
    // 圖上那一塊很窄時點不到，按數字也看得到是哪些資料。
    await page.getByRole('button', { name: '列出數字' }).click()
    await page.locator('.numbers tbody tr', { hasText: '倉庫' }).getByRole('button', { name: '900' }).click()
    await page.getByText('2026/12/02').waitFor()
    await page.getByRole('button', { name: '圓餅' }).click()
    await page.getByRole('button', { name: '另外存成新的' }).click()
    await page.getByLabel('名稱').fill('地點比例'); await page.keyboard.press('Enter')
    await page.locator('.views').getByRole('button', { name: '地點比例' }).waitFor()
    await page.locator('.chart').waitFor()
    expect((await world.pool.query(`select kind, config->'chart'->>'shape' as shape from tabloom.views where name = '地點比例'`)).rows).toEqual([{ kind: 'chart', shape: 'pie' }])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('貼上很亂的清單時，主動問同一個地點的兩種寫法與貼了兩次的資料', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(8000)
    await page.evaluate((t) => navigator.clipboard.writeText(t), MESSY[0]!.clipboard!)
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.keyboard.press('Control+v')
    const asked = page.getByRole('region', { name: '看起來重複的內容' })
    await asked.getByText('都寫成「三樓」').waitFor()
    await asked.getByText(/有 4 筆貼了兩次/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-doubts.png` })
    await page.getByRole('button', { name: '先取個名稱，再放入 900 筆' }).waitFor()
    await asked.getByText(/有 4 筆貼了兩次/).click()
    await page.getByRole('button', { name: '先取個名稱，再放入 904 筆' }).waitFor()
    await asked.getByText(/有 4 筆貼了兩次/).click()
    await page.getByLabel('新表的名稱').fill('報修單')
    await page.getByRole('button', { name: '建立並放入 900 筆' }).click()
    await page.getByRole('heading', { name: '報修單' }).waitFor()
    expect((await world.pool.query(`select count(*)::int as n, count(*) filter (where "地點" = '3樓')::int as old from public."報修單"`)).rows).toEqual([{ n: 900, old: 0 }])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('從空白的圖開始畫計畫：拖長條就存進表格，也能復原；平常打開只是看', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  const value = async (month: string) => Number((await world.pool.query(`select "預算" as v from public."每月計畫" where "月份" = $1`, [month])).rows[0]?.v)
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('＋ 圖表、日曆…').click()
    await page.locator('.layouts').getByText('在圖上畫計畫').click()
    await page.getByLabel('要計畫什麼數字').fill('預算')
    await page.getByLabel('從哪個月開始').fill('2027-01')
    await page.getByRole('button', { name: '建立，開始畫' }).click()
    const march = page.locator('.chart [aria-label^="2027/03"]')
    await march.waitFor()
    const drag = async (dy: number) => { const b = (await march.locator('.fill').boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + 3); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + 3 + dy / 2); await page.mouse.move(b.x + b.width / 2, b.y + 3 + dy); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-drag.png` }); await page.mouse.up() }
    await drag(80)
    await page.getByText(/已把「2027\/03」的「預算」改成/).waitFor()
    await expect.poll(() => value('2027-03-01')).toBeLessThan(80)
    expect(await page.locator('.pick:not(.edit-here)').count()).toBe(0)
    await page.getByRole('button', { name: '復原', exact: true }).click()
    await expect.poll(() => value('2027-03-01')).toBe(100)
    // 點一下直接打數字。
    await march.click()
    await page.locator('.edit-rows input').waitFor()
    await page.keyboard.type('135'); await page.keyboard.press('Enter')
    await expect.poll(() => value('2027-03-01')).toBe(135)
    // 改好了就只是看，拖不動。
    await page.getByRole('button', { name: '改好了' }).click()
    await drag(80)
    await page.waitForTimeout(400)
    expect(await value('2027-03-01')).toBe(135)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機上的報告：清單一筆一段、看得到完整內容；清單面板開著也能換表', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '直接改：開會時更正月報')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    await view(page, '維修月報')
    const row = page.locator('.tile-list tbody tr').first()
    await row.scrollIntoViewIfNeeded()
    // 每一欄都寫得完整，不會只剩「20…」。
    const cut = () => page.locator('.tile-list td').evaluateAll((all) => all.filter((td) => [td, ...td.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0)).map((td) => td.textContent))
    expect(await cut()).toEqual([])
    await page.getByRole('button', { name: '改資料' }).click()
    await row.locator('td[data-label="費用"] button').click()
    await page.keyboard.type('7777'); await page.keyboard.press('Enter')
    await expect.poll(async () => (await world.pool.query('select count(*)::int as n from public."維修紀錄" where "費用" = 7777')).rows[0].n).toBe(1)
    expect(await cut()).toEqual([])
    // 列出底下那幾筆的面板在畫面下半部，打開「所有表格」時要讓開。
    await page.locator('.tile-number').first().click()
    // 三位試用者都滑不動：窄螢幕的樣式曾經把捲動關掉，只看得到第一筆。
    await page.locator('.edit-rows .card').last().waitFor()
    const box = (await page.locator('.edit-rows').boundingBox())!
    await page.mouse.move(box.x + 100, box.y + 200); await page.mouse.wheel(0, 3000)
    await expect.poll(async () => (await page.locator('.edit-rows .card').last().boundingBox())!.y).toBeLessThan(box.y + box.height - 40)
    // 改完不必關掉面板，就看得到「已改好」。
    await page.locator('.edit-rows .card').last().getByRole('button').nth(1).click()
    await page.keyboard.type('8888'); await page.keyboard.press('Enter')
    const said = page.locator('.toast', { hasText: '8,888' })
    await said.waitFor()
    expect((await said.boundingBox())!.y + (await said.boundingBox())!.height).toBeLessThanOrEqual(box.y)
    await page.getByRole('button', { name: /所有表格/ }).click()
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.locator('h1', { hasText: '客戶' }).waitFor()
    // 甘特圖最下面一件的選單：不管往上或往下開，「完成」都要在畫面裡，也不會列出自己。
    await EDITING.find((t) => t.id === '直接改：搬遷時程')!.before!(world.call, world.pool)
    await page.reload()
    await page.getByRole('button', { name: /所有表格/ }).click()
    await page.locator('.sidebar').getByText('搬遷', { exact: true }).click()
    await view(page, '時程')
    await settings(page); await page.getByRole('button', { name: '標出負責人、先後、里程碑' }).click()
    await page.getByLabel('先後', { exact: true }).click()
    await page.getByRole('button', { name: '好了', exact: true }).click()
    for (const name of ['簽約', '打包', '搬運', '網路安裝', '驗收']) {
      await page.locator('.time-label').getByText(name, { exact: true }).click()
      await page.locator('.bar-card').getByLabel('要等哪幾件').click()
      await page.locator('.choices li', { hasText: '找搬家公司' }).waitFor()
      expect(await page.locator('.choices li', { hasText: name }).count()).toBe(0)
      const finish = (await page.locator('.choices .finish button.primary').boundingBox())!
      expect(finish.y).toBeGreaterThan(0); expect(finish.y + finish.height).toBeLessThanOrEqual(page.viewportSize()!.height)
      if (name !== '打包') { await page.keyboard.press('Escape'); await page.locator('.bar-card').waitFor({ state: 'detached' }); continue }
      // 選好就按「儲存」，不必先按「完成」。
      await page.locator('.choices li', { hasText: '簽約' }).click()
      await page.locator('.choices .finish').getByRole('button', { name: '儲存' }).click()
      await page.locator('.bar-card').waitFor({ state: 'detached' })
    }
    // 好幾件的先後一次設好；繞回自己的擋下來，已經設好的「打包」等「簽約」要留著。
    await settings(page); await page.getByRole('button', { name: '一次設好先後' }).click()
    const waits = (name: string) => page.getByLabel(`「${name}」要等`)
    expect(await waits('打包').locator('option:checked').innerText()).toBe('簽約')
    await waits('簽約').selectOption({ label: '打包' })
    await page.getByText('等來等去會等到自己').waitFor()
    await waits('簽約').selectOption({ label: '不用等' })
    await waits('搬運').selectOption({ label: '打包' }); await waits('驗收').selectOption({ label: '搬運' })
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-order.png` })
    await page.getByRole('button', { name: '儲存 2 件' }).click()
    await page.getByText('已存好 2 件的先後').waitFor()
    await settings(page); await page.getByRole('button', { name: '一次設好先後' }).click()
    // 訊息比重新讀到的內容早一點出現，視窗會跟著換成新的。
    await expect.poll(() => Promise.all(['簽約', '打包', '搬運', '驗收'].map((n) => waits(n).locator('option:checked').innerText()))).toEqual(['不用等', '簽約', '打包', '搬運'])
    await page.getByRole('button', { name: '取消' }).click()
    // 訊息說得出改了什麼；被往後推到週末的，說是哪一天。
    const change = async (name: string, field: string, value: string) => {
      await page.locator('.time-label').getByText(name, { exact: true }).click()
      await page.locator('.bar-card').getByLabel(field).fill(value)
      await page.locator('.bar-card header').click()
      await page.locator('.bar-card').getByRole('button', { name: '儲存' }).click()
    }
    await change('簽約', '完成日', '2027/01/01')
    await page.getByText(/已把「簽約」的「完成日」改成「2027\/01\/01」，要等它的「打包、搬運」也往後排好了，有 2 件碰到週末/).waitFor()
    // 兩天的長條只有幾個像素寬，點到邊緣也要選得起來。
    await page.locator('.time-bar').last().scrollIntoViewIfNeeded()
    const bar = (await page.locator('.time-bar').last().boundingBox())!
    await page.touchscreen.tap(bar.x + bar.width + 3, bar.y + bar.height / 2)
    await page.getByRole('button', { name: '改內容', exact: true }).tap()
    await page.locator('.bar-card').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('報告平常只是看；按「改資料」才能改清單與圖底下的資料，數字跟著變，也能復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const rows = [['冷氣', '2026/12/03', '一樓', '500', '處理中'], ['門禁', '2026/12/05', '一樓', '300', '完成'], ['燈具', '2026/12/02', '倉庫', '900', '處理中']]
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '報修', fields: ['項目', '日期', '地點', '費用', '狀態'], kinds: ['text', 'date', 'select', 'number', 'select'], rows })
  const cost = async () => (await world.pool.query(`select "項目" as n, "費用"::int as v from public."報修" order by 1`)).rows.map((r) => `${r.n}${r.v}`).join()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('報修', { exact: true }).click()
    await page.getByText('＋ 圖表、日曆…').click()
    await page.locator('.layouts').getByText('報告', { exact: true }).click()
    await page.getByRole('button', { name: '建立報告' }).click()
    const list = page.getByRole('region', { name: '還沒完成的' }), sum = page.locator('.tile-number').first()
    await list.getByText('冷氣').waitFor(); await sum.getByText('1,700').waitFor()
    expect(await page.locator('.edit-cell').count()).toBe(0)
    await page.getByRole('button', { name: '改資料' }).click()
    await list.getByRole('button', { name: '改「冷氣」的「費用」' }).click()
    await page.keyboard.type('600'); await page.keyboard.press('Enter')
    await sum.getByText('1,800').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-report.png` })
    // 圖上的一塊是好幾筆加起來的：列出那幾筆來改。
    const place = page.getByRole('region', { name: '各地點費用' })
    await place.locator('[role=button][aria-label^="一樓"]').click()
    const side = page.getByRole('complementary', { name: '改「一樓」的資料' })
    await side.getByRole('button', { name: '改「門禁」的「費用」' }).click()
    await page.keyboard.type('1000'); await page.keyboard.press('Enter')
    await sum.getByText('2,500').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-side.png` })
    expect(await cost()).toBe('冷氣600,燈具900,門禁1000')
    await page.getByRole('button', { name: '復原', exact: true }).click()
    await sum.getByText('1,800').waitFor()
    await page.getByRole('button', { name: '改好了' }).click()
    expect(await page.locator('.edit-cell').count()).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('時間軸上畫了一天又改畫另一天：卡片上的日期跟著換，存的是最後畫的那天，打好的名稱還在', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '提醒單', fields: ['名稱', '提醒時間'], kinds: ['text', 'datetime'], rows: [['交報告', '2026/12/28 09:00'], ['訂便當', '2026/12/30 09:00']] })
  await world.call('POST', '/tables/提醒單/views', { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by: '提醒時間', timeline: {} } })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('提醒單', { exact: true }).click()
    await view(page, '時程')
    const track = (await page.locator('.time-new .time-track').boundingBox())!, y = track.y + track.height / 2
    const card = page.getByRole('form', { name: '新增一件事' }), when = async () => /\d{4}\D\d{2}\D\d{2}/.exec(await card.getByLabel('提醒時間').inputValue().catch(() => card.locator('.bar-line').nth(1).innerText()))?.[0]
    const day = async (x: number) => { await page.mouse.click(x, y); await card.waitFor(); const box = (await page.locator('.time-drawn').boundingBox())!; return box.x }
    const first = await day(track.x + 60), before = await when()
    await card.getByLabel('名稱').fill('開會')
    const second = await day(track.x + 230)
    expect(second).toBeGreaterThan(first)
    await expect.poll(when).not.toBe(before)
    const shown = (await when())!.replace(/\D/g, '-')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-again.png` })
    await card.getByRole('button', { name: '新增' }).click()
    await card.waitFor({ state: 'detached' })
    expect((await world.pool.query(`select to_char("提醒時間" at time zone 'Asia/Taipei', 'YYYY-MM-DD') as d from public."提醒單" where "名稱" = '開會'`)).rows).toEqual([{ d: shown }])
    // 新的橫條就在剛才虛線框的位置。
    await expect.poll(async () => Math.abs((await page.locator('.time-bar', { has: page.getByRole('button', { name: /^開會，/ }) }).boundingBox())!.x - second)).toBeLessThan(3)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('時間軸沒有結束日：拖出好幾天時按一下就加上並記好；也能從圖上方加，再把原本的一天拉長', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const fill = async (name: string, fields: string[], kinds: string[], rows: string[][], by: string) => { await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name, fields, kinds, rows }); await world.call('POST', `/tables/${name}/views`, { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by, timeline: {} } }) }
  await fill('提醒單二', ['名稱', '提醒時間'], ['text', 'datetime'], [['交報告', '2026/12/28 09:00'], ['訂便當', '2026/12/30 09:00']], '提醒時間')
  await fill('值班', ['時間起', 'a'], ['datetime', 'number'], [['2026/12/28 09:00', ''], ['2026/12/30 09:00', '']], '時間起')
  const page = await world.open(browser), bar = (name: string) => page.locator('.time-bar', { has: page.getByRole('button', { name: new RegExp(`^${name}，`) }) })
  const go = async (table: string) => { await page.locator('.sidebar').getByText(table, { exact: true }).click(); await view(page, '時程'); await page.locator('.time-bar').first().waitFor() }
  try {
    page.setDefaultTimeout(5000)
    await go('提醒單二')
    const track = (await page.locator('.time-new .time-track').boundingBox())!, y = track.y + track.height / 2, day = (await bar('交報告').boundingBox())!.width + 2
    await page.mouse.move(track.x + day * 8.5, y); await page.mouse.down(); await page.mouse.move(track.x + day * 10, y); await page.mouse.move(track.x + day * 11.5, y); await page.mouse.up()
    const card = page.getByRole('form', { name: '新增一件事' })
    await card.getByLabel('名稱').fill('出差')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-more.png` })
    await card.getByRole('button', { name: '加上結束日，記到這天' }).click()
    await card.getByText(/，4 天/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ended.png` })
    await card.getByRole('button', { name: '新增' }).click()
    await card.waitFor({ state: 'detached' })
    const days = async () => (await world.pool.query(`select "名稱" as n, "結束日" - ("提醒時間" at time zone 'Asia/Taipei')::date as d from public."提醒單二" order by 1`)).rows
    expect(await days()).toEqual(expect.arrayContaining([{ n: '出差', d: 3 }]))
    // 原本只有一天的也能拉長。
    // 新的那一件畫出來時整張圖會往旁邊移，等它出現再量位置，不然會按空。
    await bar('出差').waitFor()
    await bar('訂便當').hover()
    const grip = (await bar('訂便當').locator('.time-grip[data-side=end]').boundingBox())!
    await page.mouse.move(grip.x + grip.width / 2, grip.y + 8); await page.mouse.down(); await page.mouse.move(grip.x + day, grip.y + 8); await page.mouse.move(grip.x + grip.width / 2 + day * 2, grip.y + 8); await page.mouse.up()
    await expect.poll(days).toEqual(expect.arrayContaining([{ n: '訂便當', d: 2 }]))
    // 只有一天的事，結束日填同一天也存得進去。
    await page.mouse.click(track.x + day * 3.5, (await page.locator('.time-new .time-track').boundingBox())!.y + 10)
    await card.getByLabel('名稱').fill('只有一天'); await card.getByRole('button', { name: '新增' }).click()
    await bar('只有一天').waitFor()
    // 還沒有結束日就直接拉長：問要不要加上，不會變成整件搬走。
    await go('值班')
    await page.locator('.time-bar').first().hover()
    const bare = (await page.locator('.time-bar .time-grip').first().boundingBox())!
    await page.mouse.move(bare.x + bare.width / 2, bare.y + 8); await page.mouse.down(); await page.mouse.move(bare.x + day, bare.y + 8); await page.mouse.move(bare.x + bare.width / 2 + day * 2, bare.y + 8); await page.mouse.up()
    await page.getByText('要做到 12/30').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stretch.png` })
    expect((await world.pool.query(`select count(*)::int as n from public."值班" where "時間起" = '2026-12-28 09:00+08'`)).rows).toEqual([{ n: 1 }])
    await page.getByRole('button', { name: '關閉' }).first().click()
    // 從圖上方加；沒有名稱欄的也能順手加上。
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-bare.png` })
    await page.getByRole('button', { name: '哪些能改，還能加' }).click()
    await page.getByRole('button', { name: '加上結束日' }).click()
    await settings(page); await expect.poll(() => page.getByLabel('到哪天結束').inputValue()).toBe('結束日')
    await fill('值班二', ['名稱', '時間起'], ['text', 'datetime'], [['小王', '2026/12/28 09:00']], '時間起')
    await page.reload(); await go('值班二')
    await bar('小王').hover()
    const own = (await bar('小王').locator('.time-grip').boundingBox())!
    await page.mouse.move(own.x + own.width / 2, own.y + 8); await page.mouse.down(); await page.mouse.move(own.x + own.width / 2 + day * 3, own.y + 8, { steps: 4 }); await page.mouse.up()
    await page.getByRole('button', { name: '加上結束日，記到這天' }).click()
    await bar('小王').getByText('12/28 到 12/31，4 天').waitFor()
    await go('值班')
    await page.locator('.time-bar button').first().click()
    await page.getByRole('form', { name: /^改「/ }).getByLabel('名稱').fill('小王值班')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-named.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('甘特圖從只有日期的表開始：點一條就能打上名稱、拖出一條也能，需要的欄位順手加好；負責人也找得到', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '測試甘特', fields: ['時間起', '時間迄', 'a'], kinds: ['datetime', 'datetime', 'number'],
    rows: [['2026/12/09 09:00', '2026/12/21 09:00', ''], ['2026/12/29 09:00', '2027/01/11 09:00', '']] })
  await world.call('POST', '/tables/測試甘特/views', { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by: '時間起', timeline: { end: '時間迄' } } })
  const names = async () => (await world.pool.query(`select "名稱" as n from public."測試甘特" order by "時間起"`).catch(() => ({ rows: [] as { n: string | null }[] }))).rows.map((r) => r.n)
  const page = await world.open(browser)
  page.setDefaultTimeout(5000)
  try {
    await page.locator('.sidebar').getByText('測試甘特', { exact: true }).click(); await view(page, '時程')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-unnamed.png` })
    // 打開不打字就關掉，不會多一欄。
    const card = page.locator('.bar-card')
    await page.locator('.time-bar button').first().click(); await card.getByLabel('名稱').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-unnamed-card.png` })
    await card.getByRole('button', { name: '關閉' }).click()
    expect(await names()).toEqual([])
    // 游標已經停在名稱上，直接打就好。
    await page.locator('.time-bar button').first().click(); await page.keyboard.type('整理需求'); await page.keyboard.press('Enter')
    await expect.poll(names).toEqual(['整理需求', null])
    await page.getByRole('button', { name: /^整理需求，/ }).waitFor()
    // 拖出新的一條。
    const track = (await page.locator('.time-new .time-track').boundingBox())!
    await page.mouse.move(track.x + 300, track.y + 12); await page.mouse.down(); await page.mouse.move(track.x + 340, track.y + 12); await page.mouse.move(track.x + 380, track.y + 12); await page.mouse.up()
    await page.keyboard.type('請廠商報價'); await page.keyboard.press('Enter')
    await expect.poll(async () => (await names()).includes('請廠商報價')).toBe(true)
    // 還沒有負責人這一欄也直接打，存的時候才加上；第二件就能挑。
    const whose = async (which: RegExp) => { await page.getByRole('button', { name: which }).click(); await card.getByLabel('負責人').fill('林小姐') }
    await whose(/^整理需求，/); await card.getByRole('button', { name: '儲存' }).click(); await card.waitFor({ state: 'detached' })
    await page.locator('.time-bar').getByText('林小姐').waitFor()
    await whose(/^請廠商報價，/); await page.locator('.choices').getByText('林小姐', { exact: true }).click(); await card.getByRole('button', { name: '儲存' }).click()
    await expect.poll(() => page.locator('.time-bar').getByText('林小姐').count()).toBe(2)
    await page.getByRole('button', { name: '打上名稱' }).waitFor()
    await page.getByRole('button', { name: /^整理需求，/ }).click(); await card.getByLabel('負責人').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-named2.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('甘特圖：從空白拖出一條就新增；點一下改內容；標出先後後，前面延了後面跟著延', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '搬遷', fields: ['項目', '負責人', '進度', '開始日', '完成日'], kinds: ['text', 'select', 'select', 'date', 'date'],
    rows: [['找廠商', '林小姐', '進行中', '2026/12/21', '2026/12/24'], ['簽約', '陳先生', '待處理', '2026/12/25', '2026/12/28'], ['搬家具', '林小姐', '待處理', '2026/12/29', '2027/01/02']] })
  await world.call('POST', '/tables/搬遷/views', { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by: '開始日', timeline: { end: '完成日', color: '進度' } } })
  const rows = async () => Object.fromEntries((await world.pool.query(`select "項目" as n, "負責人" as who, "開始日"::text as a, "完成日"::text as b from public."搬遷"`)).rows.map((r) => [r.n, [r.a?.slice(5), r.b?.slice(5), r.who].join(' ')]))
  const page = await world.open(browser)
  const pull = async (from: { x: number; y: number }, dx: number, dy = 0) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx / 2, from.y + dy / 2); await page.mouse.move(from.x + dx, from.y + dy); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-pull.png` }); await page.mouse.up() }
  const mid = async (l: import('playwright-core').Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, right: b.x + b.width } }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('搬遷', { exact: true }).click()
    await view(page, '時程')
    const bar = (name: string) => page.locator('.time-bar', { has: page.getByRole('button', { name: new RegExp(`^${name}，`) }) })
    await bar('簽約').waitFor()
    // 新增
    const blank = await mid(page.locator('.time-new .time-track'))
    await pull(blank, 90)
    const card = page.getByRole('form', { name: '新增一件事' })
    await card.getByLabel('項目').fill('通知住戶')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-new.png` })
    await card.getByRole('button', { name: '新增' }).click()
    await bar('通知住戶').waitFor()
    // 點一下改負責人
    await bar('簽約').getByRole('button').click()
    const edit = page.getByRole('form', { name: '改「簽約」' })
    await edit.getByLabel('負責人').click(); await page.keyboard.press('Control+a'); await page.keyboard.type('林小姐'); await page.keyboard.press('Enter')
    await edit.getByRole('button', { name: '儲存' }).click()
    await expect.poll(async () => (await rows())['簽約']).toBe('12-25 12-28 林小姐')
    // 改到一半按關閉，先問要不要存。
    await bar('簽約').getByRole('button').click()
    await edit.getByLabel('項目').fill('簽約二'); await page.keyboard.press('Escape')
    await edit.getByText('還沒儲存。').waitFor()
    await edit.getByRole('button', { name: '不要了' }).click(); await edit.waitFor({ state: 'detached' })
    // 先後
    await settings(page); await page.getByRole('button', { name: '標出負責人、先後、里程碑' }).click()
    await page.getByRole('checkbox', { name: '先後' }).check(); await page.getByRole('button', { name: '好了' }).click()
    // 沒有日期、圖上看不到的前置工作，多拉一條線時要留著。
    await page.getByText(/已存到「時程」/).waitFor()
    const hidden = (await world.call('POST', '/tables/搬遷/rows', { values: { 項目: '訂便當' } })).id, moving = (await world.pool.query(`select id::text from public."搬遷" where "項目" = '搬家具'`)).rows[0].id
    await world.call('POST', '/tables/搬遷/changes', { update: [{ id: moving, values: { 要等哪幾件: hidden } }] })
    await page.reload(); await bar('簽約').waitFor()
    const join = async (a: string, b: string) => { await bar(a).hover(); const from = await mid(bar(a).locator('.time-join')), to = await mid(bar(b)); await pull(from, to.x - from.x, to.y - from.y); await page.getByText(`「${b}」要等「${a}」做完`).waitFor() }
    await join('找廠商', '簽約'); await join('簽約', '搬家具')
    if (process.env.SHOT) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOT}-waits.png` }) }
    const { rows: [pairs] } = await world.pool.query<{ t: string }>(`select c.table_name as t from information_schema.columns c where c.table_schema = 'public' and c.table_name like '%要等哪幾件%' limit 1`)
    expect((await world.pool.query(`select from public."${pairs!.t}"`)).rowCount).toBe(3)
    // 反過來等會繞成一圈，擋下。
    await bar('搬家具').hover()
    const last = await mid(bar('搬家具').locator('.time-join')), first = await mid(bar('找廠商'))
    await pull(last, first.x - last.x, first.y - last.y)
    await page.getByText(/不能反過來再等一次/).waitFor()
    // 前面延三天，後面兩件都跟著延，一次復原。
    const grip = await mid(bar('找廠商').locator('.time-grip[data-side=end]')), one = (await bar('找廠商').boundingBox())!.width / 4
    await pull(grip, one * 3)
    await page.getByText(/要等它的「簽約、搬家具」也往後排好了/).waitFor()
    await expect.poll(rows).toMatchObject({ 找廠商: '12-21 12-27 林小姐', 簽約: '12-28 12-31 林小姐', 搬家具: '01-01 01-05 林小姐' })
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await expect.poll(rows).toMatchObject({ 找廠商: '12-21 12-24 林小姐', 簽約: '12-25 12-28 林小姐', 搬家具: '12-29 01-02 林小姐' })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('甘特圖：里程碑、大項底下分小項、和原定計畫比；拖大項時底下一起動', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '搬遷專案', fields: ['項目', '負責人', '狀態', '開始日', '完成日'], kinds: ['text', 'select', 'select', 'date', 'date'],
    rows: [['準備', '', '', '', ''], ['找廠商', '林小姐', '完成', '2026/12/21', '2026/12/24'], ['簽約', '陳先生', '進行中', '2026/12/25', '2026/12/28'], ['搬家具', '林小姐', '待處理', '2026/12/29', '2027/01/02'], ['驗收', '陳先生', '待處理', '2027/01/06', '2027/01/06']] })
  await world.call('POST', '/tables/搬遷專案/views', { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by: '開始日', timeline: { end: '完成日', color: '狀態' } } })
  const rows = async () => Object.fromEntries((await world.pool.query(`select "項目" as n, "開始日"::text as a, "完成日"::text as b from public."搬遷專案"`)).rows.map((r) => [r.n, `${r.a?.slice(5) ?? ''} ${r.b?.slice(5) ?? ''}`]))
  const page = await world.open(browser)
  const shot = async (n: string) => { if (process.env.SHOT) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOT}-${n}.png` }) } }
  const mid = async (l: import('playwright-core').Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('搬遷專案', { exact: true }).click()
    await view(page, '時程')
    const bar = (name: string) => page.locator('.time-bar', { has: page.getByRole('button', { name: new RegExp(`^${name}，`) }) })
    await bar('簽約').waitFor()
    await settings(page); await page.getByRole('button', { name: '標出負責人、先後、里程碑' }).click()
    for (const name of ['里程碑', '大項小項', '和原定計畫比']) { await page.getByRole('checkbox', { name }).check(); await expect.poll(() => page.getByRole('checkbox', { name }).isChecked()).toBe(true); await expect.poll(() => page.getByRole('checkbox', { name }).isEnabled()).toBe(true) }
    await shot('marks')
    await page.getByRole('button', { name: '好了' }).click()
    await page.getByText(/每件的完成日都一樣/).waitFor()
    // 里程碑
    await bar('驗收').getByRole('button').click()
    await page.getByRole('form', { name: '改「驗收」' }).getByLabel('里程碑').check()
    await page.getByRole('button', { name: '儲存' }).click()
    await page.locator('.time-bar[data-mark]').waitFor()
    // 收進大項：大項自己沒有日期，照小項算。
    for (const name of ['找廠商', '簽約']) {
      await bar(name).getByRole('button').click()
      const card = page.getByRole('form', { name: `改「${name}」` })
      await card.getByLabel('屬於哪個大項').click(); await card.getByRole('listitem').filter({ hasText: '準備' }).click()
      if (name === '簽約') await shot('card')
      await card.getByRole('button', { name: '儲存' }).click()
      await card.waitFor({ state: 'detached' })
    }
    await page.locator('.time-row[aria-label="準備"]').getByText('1/2').waitFor()
    expect(await page.locator('.time-row').evaluateAll((l) => l.map((r) => r.getAttribute('aria-label')))).toEqual(['準備', '找廠商', '簽約', '搬家具', '驗收', null])
    // 拖大項，底下兩件一起延兩天，看得出晚了。
    const from = await mid(bar('準備')), day = (await bar('準備').boundingBox())!.width / 8
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + day, from.y); await page.mouse.move(from.x + day * 2 + 2, from.y); await page.mouse.up()
    await expect.poll(rows).toEqual({ 準備: ' ', 找廠商: '12-23 12-26', 簽約: '12-27 12-30', 搬家具: '12-29 01-02', 驗收: '01-06 01-06' })
    await page.getByText('比原定：2 件晚了').click()
    await expect.poll(() => page.getByRole('status', { name: '和原定計畫比' }).innerText()).toMatch(/2 件晚了[^]*晚最多：「找廠商、簽約」2 天[^]*全部做完的日子不變/)
    await shot('late')
    // 打天數時，寫清楚底下哪幾件會一起動。
    await page.getByRole('button', { name: '挑幾件延後或提前' }).click()
    await page.getByLabel('哪一件').selectOption({ label: '準備（2026/12/23 到 2026/12/30）' })
    await page.getByLabel('幾天').fill('1')
    await page.getByText('底下的 2 件（找廠商、簽約）一起延後 1 天。').waitFor()
    await page.getByRole('button', { name: '2 件都延後 1 天' }).waitFor()
    await page.getByRole('button', { name: '取消' }).click()
    // 在大項底下加一件
    await page.getByRole('button', { name: '在「準備」底下加一件' }).click()
    const card = page.getByRole('form', { name: '新增一件事' })
    await card.getByLabel('項目').fill('通知住戶'); await card.getByRole('button', { name: '新增' }).click()
    await page.locator('.time-row[aria-label="準備"]').getByText('1/3').waitFor()
    await page.getByText(/1 件後來加的/).waitFor()
    await page.getByRole('button', { name: '收起「準備」' }).click()
    await expect.poll(() => bar('簽約').count()).toBe(0)
    await shot('folded')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('本人填好新的內容，維護的人按一下就照改', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：處理大家的回報')!.before!(world.call, world.pool)
  await world.pool.query(`update tabloom.answers set note = '', changes = '[{"field": "座位", "value": "5 樓 C9"}]' where note like '座位%'`)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('通訊錄', { exact: true }).click()
    await page.getByRole('button', { name: '看誰回覆了' }).click()
    await page.getByRole('button', { name: '照他說的改' }).first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-apply.png` })
    await page.getByRole('button', { name: '這 2 筆都照他們說的改' }).click()
    await page.getByText('已照 2 筆回覆改好').waitFor()
    await expect.poll(() => page.getByText(/要你修改的/).count()).toBe(0)
    expect((await world.pool.query(`select from 通訊錄 where 分機 = '3999' or 座位 = '5 樓 C9'`)).rowCount).toBeGreaterThan(1)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('單選的格子已經選到時，再點一下就打開清單', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    const cell = page.locator('.grid td[data-kind="select"]').first()
    await cell.click({ position: { x: 60, y: 10 } })
    expect(await page.locator('.choices').count()).toBe(0)
    await page.waitForTimeout(600)
    await cell.click({ position: { x: 60, y: 10 } })
    await page.locator('.choices').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('校驗完按「做好了」，照每一台自己的週期排下一次；續約接著原本的日期', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：校驗完排下一次')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-next-${n}.png` }) }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('儀器校驗', { exact: true }).click()
    await (await idea(page, '「下次校驗日」快到時提醒我')).click()
    // 校驗要先約廠商，預設一個月前就提醒。
    expect(await page.getByLabel('提前幾天提醒').inputValue()).toBe('30')
    await page.getByRole('button', { name: '開始提醒' }).click()
    await page.getByText('共 6 筆').waitFor()
    await shot('list')
    for (const n of ['卡尺-01', '壓力表-02', '電子秤-03', '溫度計-04', '卡尺-05', '壓力表-06']) await page.getByLabel(`選取「${n}」`).click()
    await page.getByRole('button', { name: /」排下一次/ }).click()
    await page.getByRole('button', { name: '照每一筆自己的間隔' }).waitFor()
    await shot('dialog')
    await page.getByRole('button', { name: '記下來，排好下一次' }).click()
    await page.getByText('現在沒有要處理的').waitFor()
    await page.getByText('已排好 6 筆').waitFor()
    await page.getByRole('button', { name: '只改回其中幾筆' }).click()
    await page.getByRole('heading', { name: /最近改了什麼/ }).waitFor()
    // 同一次改的兩個日期放在一起，勾一下就好。
    await expect.poll(() => page.locator('.recent input[type=checkbox]').count()).toBe(6)
    await page.locator('.recent').getByLabel(/電子秤-03/).check()
    await page.getByRole('button', { name: '把這 1 筆改回去' }).waitFor()
    await shot('review')
    await page.keyboard.press('Escape')
    // 提醒空了，按表格名稱要看到全部資料；其中一台沒做，兩個日期一起改回，面板留著。
    await page.locator('.sidebar').getByText('儀器校驗', { exact: true }).click()
    await page.getByText('共 26 筆').waitFor()
    await page.getByLabel('打開「電子秤-03」').click()
    await page.getByRole('button', { name: '誰改過、改回', exact: true }).click()
    await page.getByRole('button', { name: '看整張表最近改了什麼，一次改回' }).waitFor()
    await page.getByRole('button', { name: '這 2 項一起改回' }).click()
    await page.getByText('改回原本的內容').waitFor()
    // 匯入、排下一次、改回，一共三次。
    await expect.poll(() => page.locator('.history li').count()).toBe(3)
    await shot('history')
    // 按之前就看得到會退掉哪一步，按完說得出退了什麼，也能反悔。
    expect(await page.locator('[data-guide=undo]').getAttribute('title')).toContain('1 筆的「上次校驗日」「下次校驗日」改回原本的內容')
    await page.locator('[data-guide=undo]').click()
    await page.getByText('已復原：1 筆的').waitFor()
    await expect.poll(() => page.locator('.history li').count()).toBe(4)
    await shot('undone')
    await page.getByRole('button', { name: '不要復原' }).waitFor()
    await expect.poll(() => world.pool.query(`select "下次校驗日"::text d from public."儀器校驗" order by id limit 3`).then((r) => r.rows[2].d)).toBe('2027-12-28')
    await page.locator('.sidebar').getByText('合約', { exact: true }).click()
    await page.getByRole('row', { name: /影印機租賃/ }).getByRole('button', { name: /打開/ }).click()
    await page.getByRole('button', { name: '更新好了，排下一次' }).click()
    expect(await page.getByLabel(/原本的「到期日」/).isChecked()).toBe(true)
    await page.getByText('2028/01/10').waitFor()
    await shot('one')
    await page.getByRole('button', { name: '改好日期' }).click()
    await page.getByText(/排到 2028\/01\/10/).waitFor()
    const { rows } = await world.pool.query(`select "儀器" n, "上次校驗日"::text l, "下次校驗日"::text d from public."儀器校驗" order by id limit 6`)
    expect(rows.map((r) => [r.l, r.d])).toEqual([0, 1, 2, 3, 4, 5].map((i) => ['2026-12-28', i % 2 ? '2027-06-28' : '2027-12-28']))
    await page.locator('.sidebar').getByText('儀器校驗', { exact: true }).click()
    await page.locator('[data-guide=undo]').click()
    await expect.poll(() => world.pool.query(`select "下次校驗日"::text d from public."儀器校驗" order by id limit 2`).then((r) => r.rows.map((x) => x.d))).toEqual(['2027-01-02', '2027-01-02'])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('圖表寫得出資料是哪一段期間；有日期的報告叫做月報', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：交維修月報')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const { rows: [span] } = await world.pool.query(`select to_char(min("報修日"), 'YYYY/MM/DD') a, to_char(max("報修日"), 'YYYY/MM/DD') b from public."維修紀錄"`)
    await page.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.getByRole('menuitem', { name: /圖表/ }).or(page.getByRole('button', { name: /^圖表/ })).first().click()
    await page.getByRole('button', { name: '各地點費用', exact: true }).click()
    await page.getByRole('button', { name: /^(建立|新增)/ }).last().click()
    await page.getByText(`（${span.a} 到 ${span.b}）`).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-period.png` })
    await page.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.getByRole('menuitem', { name: /報告/ }).or(page.getByRole('button', { name: /^報告/ })).first().click()
    await page.locator('dialog input[value="維修月報"]').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('座位改成和別人一樣時說一聲；本來就會重複的欄位不說', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：處理大家的回報')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const { rows: [a, b] } = await world.pool.query(`select "姓名" n, "座位" s from public."通訊錄" order by id limit 2`)
    await page.locator('.sidebar').getByText('通訊錄', { exact: true }).click()
    const cell = page.getByRole('row', { name: new RegExp(a.n) }).locator('td', { hasText: a.s }).first()
    await cell.dblclick()
    await page.keyboard.press('Control+a'); await page.keyboard.type(b.s); await page.keyboard.press('Enter')
    await page.getByText(`「${b.n}」的「座位」也是「${b.s}」`).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-twin.png` })
    await page.getByRole('button', { name: '看那一筆' }).click()
    await page.getByRole('heading', { name: b.n }).waitFor()
    // 已經有一組重複了，再多一組多半是正常的，不再提醒。
    await page.getByLabel('關閉', { exact: true }).click()
    const { rows: [c, d] } = await world.pool.query(`select "姓名" n, "座位" s from public."通訊錄" order by id offset 3 limit 2`)
    await page.getByRole('row', { name: new RegExp(c.n) }).locator('td', { hasText: c.s }).first().dblclick()
    await page.keyboard.press('Control+a'); await page.keyboard.type(d.s); await page.keyboard.press('Enter')
    await page.waitForTimeout(800)
    expect(await page.getByText(`「${d.n}」的「座位」也是`).count()).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('畫面可以先只給自己看，之後再給大家；只能看的同事也能存自己常用的', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：處理大家的回報')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('通訊錄', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.getByRole('button', { name: /^圖表/ }).click()
    await page.getByLabel(/先只給我自己看/).check()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-mine0.png` })
    await page.getByRole('button', { name: '建立圖表' }).click()
    await page.getByText(/只有你看得到/).first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-mine.png` })
    expect((await world.pool.query(`select from tabloom.views where kind = 'chart' and owner is not null`)).rowCount).toBe(1)
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('讓大家也看得到這個畫面').click()
    await page.getByText(/^大家都看得到/).waitFor()
    expect((await world.pool.query(`select from tabloom.views where kind = 'chart' and owner is null`)).rowCount).toBe(1)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('只能看的同事把常用的條件存給自己，別人看不到', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await TASKS.find((t) => t.id === '用問的找型號')!.before!(world.call, world.pool)
  const page = await world.open(browser, { as: 'view' })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('螢幕選型表', { exact: true }).click()
    await page.getByLabel('搜尋這張表').waitFor()
    await page.locator('[data-guide=sort]').click()
    await page.locator('.field-choices button').first().click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '把這個畫面存起來' }).click()
    await page.getByText('只有你看得到。').waitFor()
    expect(await page.getByLabel(/先只給我自己看/).count()).toBe(0)
    await page.getByLabel('名稱').fill('我常看的')
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await page.locator('.views').getByRole('button', { name: /我常看的/ }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-reader.png` })
    expect((await world.pool.query(`select from tabloom.views where name = '我常看的' and owner is not null`)).rowCount).toBe(1)
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('刪除這個畫面', { exact: true }).click()
    await page.locator('dialog').getByRole('button', { name: '刪除這個畫面' }).click()
    await expect.poll(() => world.pool.query(`select from tabloom.views where name = '我常看的'`).then((r) => r.rowCount)).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('打開一筆時，正在看的欄位還在畫面上；日曆一個畫面看得完一整個月', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：處理大家的回報')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('通訊錄', { exact: true }).click()
    await page.setViewportSize({ width: 1000, height: 800 })
    await page.waitForTimeout(500)
    await page.locator('[data-cell="1-1"]').waitFor()
    const far = await page.locator('[data-cell^="1-"]').count() - 1
    await page.locator(`[data-cell="1-${far}"]`).click()
    await page.keyboard.press('Space')
    await page.locator('.panel').waitFor()
    await page.waitForTimeout(300)
    const [cell, panel] = [await page.locator(`[data-cell="1-${far}"]`).boundingBox(), await page.locator('.panel').boundingBox()]
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-panel.png` })
    expect(cell!.x + cell!.width).toBeLessThanOrEqual(panel!.x + 1)
    await page.keyboard.press('Escape')
    // 這個月每一天都排滿。
    await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '排班', fields: ['名稱', '日期'], kinds: ['text', 'date'],
      rows: Array.from({ length: 31 * 7 }, (_, i) => [`早班 ${i + 1}`, `2026-12-${String(Math.floor(i / 7) + 1).padStart(2, '0')}`]) })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.reload()
    await page.locator('.sidebar').getByText('排班', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.getByRole('button', { name: /^日曆/ }).click()
    await page.getByRole('button', { name: '建立日曆' }).click()
    await page.getByText('還有 5 筆').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-cal.png` })
    const end = await page.getByRole('listitem', { name: '2026/12/31' }).boundingBox()
    expect(end!.y + end!.height).toBeLessThanOrEqual(840)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('好幾種寫法一次併成一種，沒人用的選項跟著拿掉，復原時一起回來', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：接手前人的清單')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  const kinds = async () => (await world.pool.query<{ v: string }>(`select distinct "類型" as v from "電腦清單" order by 1`)).rows.map((r) => r.v).toSorted()
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('電腦清單', { exact: true }).click()
    // 筆電放在兩個樓層，位置不是跟著類型走，不該提議拆開。
    await page.locator('[data-cell="1-1"]').waitFor()
    await page.waitForTimeout(500)
    expect(await page.locator('.advice').count()).toBe(0)
    const before = await kinds()
    await page.locator('th[data-field="類型"] button').last().click()
    await page.getByText('尋找與取代').click()
    await page.getByRole('checkbox', { name: /^NB/ }).check()
    await page.getByRole('checkbox', { name: /^筆記型電腦/ }).check()
    await page.locator('#replace-value').click()
    await page.getByRole('heading', { name: '把某個內容全部換成另一個' }).waitFor()
    await page.locator('.dialog .choices').getByText('筆電', { exact: true }).click()
    await page.getByText('換掉的寫法以後不再出現在選項裡').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-merge.png` })
    await page.getByRole('button', { name: '換掉，再換別的' }).click()
    await page.getByText(/^已把 \d+ 筆的.*換成「筆電」。/).waitFor()
    await page.getByRole('checkbox', { name: /^NB/ }).waitFor({ state: 'detached' })
    await page.getByRole('checkbox', { name: /^顯示器/ }).check()
    await page.locator('#replace-value').click()
    await page.locator('.dialog .choices').getByText('螢幕', { exact: true }).click()
    await page.getByRole('button', { name: /^換掉 \d+ 筆/ }).click()
    await page.getByText(/^已把 \d+ 筆的.*換成「螢幕」/).waitFor()
    expect(await kinds()).toEqual(before.filter((k) => k !== '顯示器' && k !== 'NB' && k !== '筆記型電腦'))
    const options = async () => (await world.pool.query<{ o: string }>(`select options::text as o from tabloom.fields where table_name = '電腦清單' and field_name = '類型'`)).rows[0]!.o
    expect(await options()).not.toContain('NB')
    await page.getByRole('button', { name: /^↶ 復原/ }).click()
    await page.getByText(/^已復原/).waitFor()
    expect(await options()).toContain('顯示器')
    await page.getByRole('button', { name: /^↶ 復原/ }).click()
    await expect.poll(kinds).toEqual(before)
    expect(await options()).toContain('NB')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('耗材庫存：剩下多少自動算，低於安全存量的會提醒', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：耗材庫存')!
  await task.before!(world.call, world.pool)
  await world.call('POST', '/tables/進出紀錄/rows', { values: { 日期: '2026-12-28', 品項: '電池', 數量: '-6', 領用人: '林小安' } })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('進出紀錄', { exact: true }).click()
    await page.getByText(/「品項」要不要改成用挑的/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stock0.png` })
    await page.locator('.advice .primary').click()
    await page.locator('dialog .primary').click()
    await page.getByRole('button', { name: '在「耗材」顯示各剩多少' }).click()
    await page.getByRole('link', { name: '打開「耗材」' }).click()
    await page.getByRole('columnheader', { name: '剩下的數量' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stock1.png` })
    await page.getByRole('button', { name: '低於「安全存量」時提醒我' }).click()
    await page.getByText('現在有 3 筆要處理').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stock2.png` })
    await page.getByRole('button', { name: '開始提醒' }).click()
    await page.locator('[data-guide=todo] .count').getByText('3').waitFor()
    for (const n of ['碳粉匣', '電池', '口罩']) await page.getByRole('gridcell', { name: n, exact: true }).waitFor()
    if (process.env.SHOT) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOT}-stock3.png` }) }
    await expect.poll(() => page.locator('.grid tbody tr[data-id]').count()).toBe(3)
    // 篩選也能和另一欄比，看得懂在比什麼。
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.getByLabel('和哪一欄比').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stock3.png` })
    // 拿來比的欄位改名，條件跟著改。
    await world.call('PATCH' as 'POST', '/tables/耗材/fields/安全存量', { name: '最低存量' })
    expect((await world.pool.query<{ o: string }>(`select config->'filters'->0->'than'->>'field' as o from tabloom.views where name = '該補的耗材'`)).rows[0]!.o).toBe('最低存量')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('耗材庫存：從「耗材」新增欄位也能直接加總還沒連起來的進出紀錄', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：耗材庫存')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('耗材', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.getByLabel('類型').selectOption('自動計算（加減乘除、天數、總分、等級、分攤、餘額）')
    await page.getByRole('button', { name: '要加總「進出紀錄」的內容，按這裡' }).click()
    await page.getByText('48 筆都對得到').waitFor()
    expect(await page.getByLabel('名稱', { exact: true }).inputValue()).toBe('剩下的數量')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sum.png` })
    await page.locator('dialog .primary').click()
    await page.getByRole('gridcell', { name: '37', exact: true }).waitFor()
    // 之後登記用挑的，數字跟著變。
    await page.locator('.sidebar').getByText('進出紀錄', { exact: true }).click()
    await page.locator('.linked, .grid td[data-kind="link"]').first().waitFor()
    await page.getByRole('button', { name: '＋ 新增一筆' }).click()
    await page.locator('.panel').getByLabel(/數量/).first().fill('6')
    // 沒有先幫他選好，才不會把領用記成進貨。
    expect(await page.locator('.in-out [aria-pressed=true]').count()).toBe(0)
    await page.getByRole('button', { name: '領用（扣掉）' }).click()
    expect(await page.locator('.panel').getByLabel(/數量/).first().inputValue()).toBe('-6')
    await page.locator('.panel').getByLabel(/品項/).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-out.png` })
    await page.locator('.panel .choices').getByText('電池', { exact: true }).click()
    await page.locator('.panel').getByRole('button', { name: /^(儲存|新增)$/ }).click()
    await page.locator('.sidebar').getByText('耗材', { exact: true }).click()
    await page.getByRole('gridcell', { name: '18', exact: true }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('一次調整一批：兩百多筆的單價一起漲、期限一起往後', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：明年的報價')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  const { rows: [at] } = await world.pool.query<{ oid: string }>(`select c.oid::regclass::text as oid from pg_class c where relname = '報價單' and relkind = 'r'`)
  const one = async (n: string) => (await world.pool.query(`select "單價"::text as p, "有效期限"::text as d from ${at!.oid} where "品項" = $1`, [n])).rows[0]
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('報價單').click()
    await page.getByLabel('搜尋這張表').fill('永昌五金')
    await page.getByText('共 138 筆').waitFor()
    await page.getByLabel('全選').check()
    await page.getByText('已選取 138 筆').waitFor()
    await page.getByRole('button', { name: '一起修改' }).click()
    await page.locator('dialog .field-choices').getByText('單價').click()
    await page.getByRole('button', { name: '各自調高或調低' }).click()
    await page.getByLabel('調整多少').fill('5')
    await page.getByText('有 6 筆的「單價」是空白的，不會改。').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-adjust.png` })
    await page.getByRole('button', { name: '改 132 筆' }).click()
    await page.getByText('已改好 132 筆的「單價」').waitFor()
    // 選取的還在，接著改日期。
    await page.getByText('已選取 138 筆').waitFor()
    // 從欄位的選單也找得到，兩頁都會改。
    await page.locator('th[data-field="有效期限"] button').last().click()
    await page.getByText('這一欄一起修改、加減').click()
    await page.getByRole('button', { name: '各自往後或往前移' }).click()
    await page.getByLabel('調整多少').fill('1')
    await page.getByRole('button', { name: '改 138 筆' }).click()
    await page.getByText('已改好 138 筆的「有效期限」').waitFor()
    expect((await one('接頭-1003')).d).toBe('2027-12-31')
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await expect.poll(async () => (await one('接頭-1003')).d).toBe('2026-12-31')
    // 18 × 1.05 是 18.9；另一家的不動。
    expect((await one('螺絲-1001')).p).toBe('19')
    expect((await one('墊片-1002')).p).toBe('55')
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await one('螺絲-1001')).p).toBe('18')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('大項和小項一起複製：新的小項掛在新的大項底下，原本的不變，復原就全部拿掉', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '搬家', fields: [{ name: '事項', kind: 'text' }, { name: '開始日', kind: 'date' }, { name: '原定完成日', kind: 'date' }] })
  await world.call('POST', '/tables/搬家/fields', { name: '大項', kind: 'link', linkTable: '搬家' })
  await world.call('POST', '/tables/搬家/fields', { name: '要等', kind: 'links', linkTable: '搬家' })
  const { rows } = await world.pool.query(`insert into public."搬家" ("事項", "開始日", "原定完成日") values ('打包', '2026-03-02', '2026-03-05'), ('整件搬家', null, null), ('搬運', '2026-03-06', '2026-03-07') returning id`)
  const [pack, all, move] = rows.map((r) => String(r.id))
  await world.call('POST', '/tables/搬家/changes', { update: [{ id: pack, values: { 大項: all } }, { id: move, values: { 大項: all, 要等: pack } }] })
  const page = await world.open(browser)
  const read = async () => (await world.pool.query(`select t.id, t."事項", t."大項", t."原定完成日"::text as due from public."搬家" t order by t.id`)).rows
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('搬家', { exact: true }).click()
    await page.getByLabel('全選').check()
    await page.getByRole('button', { name: '複製成新的' }).click()
    await page.getByRole('button', { name: '新增 3 筆' }).click()
    await page.getByText('已新增 3 筆，原本的沒有變').waitFor()
    const [a, b, c, a2, b2, c2] = await read()
    expect([a['大項'], b['大項'], c['大項']]).toEqual([b.id, null, b.id])
    expect([a2['事項'], b2['事項'], c2['事項']]).toEqual(['打包', '整件搬家', '搬運'])
    expect([a2['大項'], b2['大項'], c2['大項']]).toEqual([b2.id, null, b2.id])
    expect(a2.due).toBe('2027-03-05')
    await page.getByRole('button', { name: '復原', exact: true }).first().click()
    await expect.poll(async () => (await read()).length).toBe(3)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('複製成新的：今年的例行工作一次排好明年的，原本的不變', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：明年的例行工作')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('年度工作').click()
    await page.getByLabel('全選').check()
    await page.getByRole('button', { name: '複製成新的' }).click()
    await page.getByLabel('名稱裡的年份也換').waitFor()
    // 上一輪的狀態不帶過去，看得出「未完成」是一開始的樣子就先填好。
    expect(await page.getByLabel('狀態', { exact: true }).inputValue()).toBe('set')
    // 名單裡還沒有的人當場新增。
    await page.getByRole('button', { name: '改「負責人」' }).click()
    await page.getByLabel('要換掉的').selectOption('王志明')
    await page.locator('dialog .swap + *').click()
    await page.keyboard.type('陳冠宇')
    await page.getByText('＋ 新增選項「陳冠宇」').click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-copy2.png` })
    await page.getByRole('button', { name: '新增 36 筆' }).click()
    await page.getByText('已新增 36 筆，原本的沒有變').waitFor()
    if (process.env.SHOT) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOT}-copy3.png` }) }
    expect(await task.check(world.pool, { answer: '9', downloads: [] } as never) || '').toBe('')
    await page.getByRole('button', { name: '只看這 36 筆' }).click()
    await page.getByText('只列出剛新增的 36 筆').waitFor()
    await page.getByText('共 36 筆').waitFor()
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.locator('.field-choices').getByText('預定日期').click()
    await page.getByLabel('條件', { exact: true }).selectOption('during')
    await page.getByLabel('哪段時間').selectOption('2027 年第 1 季')
    await page.getByText('共 9 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-only.png` })
    await page.getByRole('button', { name: '回到原本的畫面' }).click()
    await page.getByRole('button', { name: '看全部資料' }).click()
    await page.getByText('共 72 筆').waitFor()
    // 篩著的那一欄改掉以後，換成只列出剛改的，不會剩一張空表。
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.locator('.field-choices').getByText('負責人').click()
    await page.keyboard.type('陳冠宇'); await page.keyboard.press('Enter')
    await page.getByText('共 12 筆').waitFor()
    await page.getByLabel('全選').check()
    await page.getByRole('button', { name: '一起修改' }).click()
    await page.locator('dialog .field-choices').getByText('負責人').click()
    await page.keyboard.type('林雅婷'); await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '改 12 筆' }).click()
    await page.getByText('，現在只列出這').waitFor()
    await page.getByText('共 12 筆').waitFor()
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await page.getByText(/已復原：12 筆/).waitFor()
    await page.getByRole('button', { name: '剛改的 12 筆' }).click()
    await page.getByText('共 72 筆').waitFor()
    await page.keyboard.press('Control+z')
    await page.getByText('共 36 筆').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('依某個日期設的提醒，處理完往後排的就是那個日期', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const zone = { check: false, timeZone: 'Asia/Taipei' }
  await world.call('POST', '/import', { ...zone, name: '設備', fields: ['名稱', '保固到期日', '上次校驗日', '下次校驗日'], kinds: ['text', 'date', 'date', 'date'], rows: [['投影機', '2027-01-05', '2026-06-01', '2027-06-01'], ['卡尺', '2028-01-05', '2026-06-01', '2027-06-01']] })
  await world.call('POST', '/tables/設備/views', { kind: 'grid', name: '快到期的設備', config: { match: 'all', remind: true, filters: [{ field: '保固到期日', op: 'within', value: '30' }], sorts: [], hidden: [] } })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備', { exact: true }).click(); await view(page, '快到期的設備')
    await page.getByLabel('全選').check()
    await page.getByRole('button', { name: '「保固到期日」排下一次' }).click()
    await page.getByRole('button', { name: '1 年' }).click()
    await page.getByRole('button', { name: '改好日期' }).click()
    await expect.poll(async () => (await world.pool.query(`select "保固到期日"::text a, "下次校驗日"::text b from public."設備" where "名稱" = '投影機'`)).rows[0]).toEqual({ a: '2028-01-05', b: '2027-06-01' })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('從首頁排下一次，視窗和在表格裡打開的一樣，不受首頁的排版影響', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const zone = { check: false, timeZone: 'Asia/Taipei' }
  await world.call('POST', '/import', { ...zone, name: '設備', fields: ['名稱', '上次校驗日', '下次校驗日'], kinds: ['text', 'date', 'date'], rows: [['投影機', '2025-12-28', '2026-12-28']] })
  await world.call('POST', '/tables/設備/views', { kind: 'grid', name: '快校驗的', config: { match: 'all', remind: true, filters: [{ field: '下次校驗日', op: 'within', value: '30' }], sorts: [], hidden: [] } })
  const page = await world.open(browser, { home: true })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.today-part').getByRole('button', { name: '排下一次' }).click()
    const dialog = page.locator('dialog[open]'), size = async (name: string) => (await dialog.getByRole('button', { name, exact: true }).boundingBox())!
    expect((await size('1 年')).height).toBeLessThan(60)
    expect((await size('半年')).y).toBe((await size('1 年')).y)
    await dialog.getByText('2027/12/28').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機上新增表格、邀請同事與畫面標籤都放得下；電腦上的選單與按鈕不用捲', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/members', { email: 'someone.with.long.name@example.com', access: 'view' })
  for (const name of ['進行中的專案', '這個月到期的', '我負責的', '還沒開始的']) await world.call('POST', '/tables/專案/views', { kind: 'grid', name, config: { match: 'all', filters: [], sorts: [], hidden: [] } })
  const page = await world.open(browser, { phone: true })
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('＋ 新增表格').click(); await page.locator('.sidebar').getByText('從空白開始').click()
    await shot('m-new')
    expect((await page.getByLabel('欄位 1', { exact: true }).boundingBox())!.width).toBeGreaterThan(180)
    await page.getByRole('button', { name: '取消' }).click()
    await page.locator('.sidebar').getByText('邀請同事、設定權限').click()
    await page.getByRole('button', { name: /^已經在用的人/ }).click()
    const remove = page.getByRole('button', { name: /^移除 someone/ })
    await remove.scrollIntoViewIfNeeded()
    await shot('m-invite')
    const at = (await remove.boundingBox())!
    expect(at.x + at.width).toBeLessThan(390)
    await page.keyboard.press('Escape')
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()
    // 右邊還有幾個要說出來，按了就列出來挑。
    await page.getByRole('button', { name: /^換個畫面/ }).click()
    await page.locator('.more-tabs .popover').getByText('還沒開始的').click()
    // 收起來以後，按鈕上看得到現在是哪一個，而且放得下。
    const pick = page.getByRole('button', { name: /^換個畫面.*還沒開始的/ }), at2 = (await pick.boundingBox())!
    expect(at2.x + at2.width).toBeLessThanOrEqual(390)
    await shot('m-views')
  } finally { await page.context().close() }
  const wide = await world.open(browser)
  try {
    wide.setDefaultTimeout(5000)
    await wide.locator('.sidebar').getByText('專案', { exact: true }).click()
    await wide.getByRole('button', { name: '表格選項' }).click()
    if (process.env.SHOT) await wide.screenshot({ path: `${process.env.SHOT}-menu.png` })
    expect((await wide.getByText('重新命名表格').boundingBox())!.y).toBeLessThan(740)
  } finally {
    await wide.context().close()
    await world.close()
  }
})

test('在格子裡打民國日期、有逗號或幣別的金額，和貼上時一樣看得懂', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '設備', fields: ['名稱', '購買日', '金額'], kinds: ['text', 'date', 'number'], rows: [['投影機', '', ''], ['卡尺', '', '']] })
  const page = await world.open(browser)
  const saved = async () => (await world.pool.query(`select "購買日"::text as d, "金額"::text as n from public."設備" order by id`)).rows
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備', { exact: true }).click()
    const type = async (row: number, column: number, text: string) => {
      await page.locator('.grid tbody tr[data-id]').nth(row).getByRole('gridcell').nth(column).click()
      await page.keyboard.type(text); await page.keyboard.press('Enter')
    }
    await page.getByRole('gridcell', { name: '投影機' }).waitFor()
    const start = await page.locator('.grid tbody tr[data-id]').first().getByRole('gridcell').evaluateAll((all) => all.findIndex((c) => c.textContent!.includes('投影機')))
    await type(0, start + 1, '114/3/1'); await type(0, start + 2, 'NT$12,000')
    await type(1, start + 1, '民國114年3月1日'); await type(1, start + 2, '1,250.5')
    await expect.poll(saved).toEqual([{ d: '2025-03-01', n: '12000' }, { d: '2025-03-01', n: '1250.5' }])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('合併成一筆：同一家廠商登記了兩次，採購都歸到留下的那一筆，可以復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：廠商登記了兩次')!
  await task.before!(world.call, world.pool)
  const state = async () => (await world.pool.query(`select c.id, v."廠商名稱" as v from public."採購" c join public."廠商" v on v.id = c."廠商" order by c.id`)).rows
  const before = await state()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('廠商', { exact: true }).click()
    await page.getByText('共 9 筆').waitFor()
    await page.getByLabel('搜尋這張表').fill('大同')
    await page.getByText('共 2 筆').waitFor()
    await page.getByLabel('全選').check()
    await page.getByRole('button', { name: '合併成一筆' }).click()
    // 先選好後來登記的那一筆。
    for (const text of ['大同紙業有限公司', '02-86001234']) expect(await page.getByRole('button', { name: text, exact: true }).getAttribute('aria-pressed')).toBe('true')
    await page.getByText('連到這幾筆的 10 筆「採購」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-merge.png` })
    await page.locator('dialog').getByRole('button', { name: '合併成一筆' }).click()
    await page.getByText('已合併成「大同紙業有限公司」').waitFor()
    expect(await task.check(world.pool, { answer: '10', downloads: [] } as never)).toBe('同樣的名稱還是可以登記兩次')
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await page.getByText('已復原：合併的 2 筆分開來').waitFor()
    expect(await state()).toEqual(before)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('拿掉還有人在用的選項時，接著問要換成哪一個', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：接手前人的清單')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  const left = async () => (await world.pool.query(`select count(*)::int as n from public."電腦清單" where "類型" = 'NB'`)).rows[0].n
  try {
    page.setDefaultTimeout(5000)
    expect(await left()).toBeGreaterThan(0)
    await page.locator('.sidebar').getByText('電腦清單').click()
    await page.locator('th[data-field="類型"] button').last().click()
    await page.getByText('改名稱、類型或選項').click()
    await page.getByRole('button', { name: /移除.*NB/ }).click()
    await page.locator('dialog .primary').click()
    await page.getByText('拿掉的「NB」還有資料在用').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-dropped.png` })
    await page.getByLabel(/換成/).last().click()
    await page.locator('dialog .choices').getByText('筆電', { exact: true }).click()
    await page.locator('dialog').getByRole('button', { name: /^換掉 \d+ 筆$/ }).click()
    await expect.poll(left).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('接著編號：漏掉的一次補上，新增時先填好下一號，再製的也有自己的號碼', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：收文登記')!
  await task.before!(world.call, world.pool)
  const codes = async () => (await world.pool.query(`select "收文號" as c from public."收文登記" order by id desc limit 3`)).rows.map((r) => r.c)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('收文登記', { exact: true }).click()
    await page.getByText('有 5 筆還沒有「收文號」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-serial.png` })
    await page.getByRole('button', { name: '接著編：收-2026-184 到 收-2026-188' }).click()
    await page.getByText('已編好 5 筆的「收文號」').waitFor()
    const panel = page.locator('.panel')
    const pick = async (label: string, value: string) => { const own = panel.getByRole('group', { name: label }); if (await own.count()) return own.getByRole('button', { name: value }).first().click(); await panel.getByLabel(label).click(); await panel.locator('.choices li', { hasText: value }).first().click() }
    const add = async (from: string, title: string, who: string) => {
      await page.getByRole('button', { name: '新增一筆' }).first().click()
      await panel.getByText('接著上一筆編的，可以改').waitFor()
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-serial2.png` })
      await panel.getByLabel('收文日期').fill('2026-12-28')
      await pick('來文單位', from)
      await panel.getByLabel('主旨').fill(title)
      await pick('承辦人', who)
      await panel.getByRole('button', { name: '新增', exact: true }).click()
    }
    await add('環保局', '廢棄物申報說明', '林雅婷')
    await expect.poll(codes).toEqual(['收-2026-189', '收-2026-188', '收-2026-187'])
    await panel.waitFor({ state: 'detached' })
    // 連續登記：號碼往下編，今天的日期留著，其他的清空。
    await page.getByRole('button', { name: '新增一筆' }).first().click()
    await panel.getByLabel('收文日期').fill('2026-12-28')
    await panel.getByLabel('主旨').fill('先登記一筆')
    await panel.getByRole('button', { name: '新增後再填一筆' }).click()
    await expect.poll(() => panel.getByLabel('收文號').inputValue()).toBe('收-2026-191')
    expect([await panel.getByLabel('收文日期').inputValue(), await panel.getByLabel('主旨').inputValue()]).toEqual(['2026/12/28', ''])
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-again.png` })
    await panel.getByLabel('關閉').click()
    // 填到一半，同事也新增了一筆。
    await page.getByRole('button', { name: '新增一筆' }).first().click()
    await expect.poll(() => panel.getByLabel('收文號').inputValue()).toBe('收-2026-191')
    await world.pool.query(`insert into public."收文登記" ("收文號", "主旨") values ('收-2026-191', '同事登記的')`)
    await panel.getByLabel('主旨').fill('道路施工通知')
    await panel.getByRole('button', { name: '新增', exact: true }).click()
    await page.getByText('收-2026-191 剛被同事用掉了，這一筆是 收-2026-192').waitFor()
    expect((await codes())[0]).toBe('收-2026-192')
    await page.locator('.grid').getByText('道路施工通知').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '再製' }).or(page.getByRole('button', { name: '再製' })).first().click()
    await expect.poll(async () => (await codes())[0]).toBe('收-2026-193')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('號碼晚一點才填進來，人已經停在那一格：接著打的會換掉它，不會接在後面', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const task = TASKS.find((t) => t.id === '登記新買的儀器')!
  await task.before!(world.call, world.pool, world.colleague)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    let release = () => {}
    const later = new Promise<void>((done) => { release = done })
    await page.route((url) => url.pathname.endsWith('/query'), async (route) => { if (route.request().postData()?.includes('notEmpty')) await later; await route.continue() })
    await page.locator('.sidebar').getByText('設備清冊', { exact: true }).click()
    await page.getByRole('button', { name: '新增一筆' }).first().click()
    const code = page.locator('.panel').getByLabel('編號')
    await code.focus()
    expect(await code.inputValue()).toBe('')
    release()
    await expect.poll(() => code.inputValue()).toBe('EQ-105')
    await page.keyboard.type('EQ-200')
    expect(await code.inputValue()).toBe('EQ-200')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('斷線時改的內容會留著，連上後自動存；別人剛改過同一格時先問', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '價目', fields: ['品名', '單價'], kinds: ['text', 'number'], rows: [['A 款', '100'], ['B 款', '200'], ['C 款', '300']] })
  const prices = async () => (await world.pool.query(`select "單價"::text as p from public."價目" order by id`)).rows.map((r) => r.p)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('價目', { exact: true }).click()
    const type = async (cell: string, text: string) => { await page.locator(`[data-cell="${cell}"]`).click(); await page.keyboard.type(text); await page.keyboard.press('Enter') }
    await page.getByText('共 3 筆').waitFor()
    await page.context().setOffline(true)
    await type('0-1', '110')
    await type('3-0', 'D 款')
    await page.getByText('連不上伺服器，剛才改的還沒存好').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-offline.png` })
    expect(await prices()).toEqual(['100', '200', '300'])
    await page.context().setOffline(false)
    await expect.poll(prices, { timeout: 20_000 }).toEqual(['110', '200', '300', null])
    await page.getByText('連不上伺服器').waitFor({ state: 'detached' })

    await world.pool.query(`update public."價目" set "單價" = 250 where "品名" = 'B 款'`)
    await type('1-1', '220')
    await page.getByText('沒有存：「B 款」的「單價」剛被同事改成「250」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-clash.png` })
    expect((await prices())[1]).toBe('250')
    await page.getByRole('button', { name: '還是用我填的「220」' }).click()
    await expect.poll(async () => (await prices())[1]).toBe('220')

    // 單筆資料也一樣，填的內容留著，再按一次才蓋過去。
    await page.getByRole('button', { name: '打開' }).nth(2).click()
    const panel = page.locator('.panel')
    await panel.getByLabel('單價').fill('330')
    await world.pool.query(`update public."價目" set "單價" = 350 where "品名" = 'C 款'`)
    await panel.getByRole('button', { name: '儲存' }).click()
    await panel.getByText('同事改了「單價」，現在是「350」').waitFor()
    expect(await panel.getByLabel('單價').inputValue()).toBe('330')
    await panel.getByRole('button', { name: '儲存' }).click()
    await expect.poll(async () => (await prices())[2]).toBe('330')

    // 看不懂的內容說清楚怎麼填。
    await type('0-1', 'NaN')
    await page.getByText('「單價」要填數字，例如 1200').waitFor()
    expect((await prices())[0]).toBe('110')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機篩選後打開一筆：畫面不會變寬，最下面的按鈕按得到', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：用手機巡檢')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('滅火器', { exact: true }).click()
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.field-choices').getByText('狀態').click()
    await page.locator('.choices li', { hasText: '還沒檢查' }).click()
    await page.getByText('共 8 筆').waitFor()
    await page.getByText('滅火器 06').click()
    const save = page.locator('.panel').getByRole('button', { name: '儲存' })
    await save.waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-wide.png` })
    const at = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, wide: innerWidth, high: innerHeight }))
    const box = (await save.boundingBox())!
    expect({ ...at, ok: box.x + box.width <= 390 && box.y + box.height <= 664 }).toEqual({ page: 390, wide: 390, high: 664, ok: true })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機登記領用：看得到剩多少，改數量還是領用，新的在最上面', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：手機領用')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('進出紀錄', { exact: true }).click()
    await page.getByRole('button', { name: '新增一筆' }).first().click()
    const panel = page.locator('.panel')
    await panel.getByLabel('品項').click()
    await panel.locator('.choices li', { hasText: '口罩' }).click()
    await panel.getByLabel('數量').fill('3')
    await panel.getByText('口罩現在剩 6 包').waitFor()
    await panel.getByRole('button', { name: '領用（扣掉）' }).click()
    await panel.getByText('口罩現在剩 6 包，存好後剩 3 包').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stock.png` })
    await panel.getByLabel('數量').fill('4')
    await panel.getByText('存好後剩 2 包').waitFor()
    await panel.getByRole('button', { name: '新增後再填一筆' }).click()
    await panel.getByText('已新增 1 筆，接著填下一筆').waitFor()
    await panel.getByLabel('關閉').click()
    // 沒填領用人也認得出來，而且在最上面。
    await expect.poll(() => page.locator('.card-title').first().innerText()).toBe('口罩')
    await page.locator('.card-title').first().click()
    await panel.getByLabel('數量').fill('5')
    await panel.getByText('口罩現在剩 2 包，存好後剩 1 包').waitFor()
    await panel.getByRole('button', { name: '儲存' }).click()
    await expect.poll(async () => (await world.pool.query(`select "數量"::text as n from public."進出紀錄" order by id desc limit 1`)).rows[0].n).toBe('-5')
    // 一個畫面看得完各剩多少，不夠的標出來。
    await page.getByRole('button', { name: /所有表格/ }).click()
    await page.locator('.sidebar').getByText('耗材', { exact: true }).click()
    await page.locator('.card', { hasText: '口罩' }).getByText('低於安全存量').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-brief.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機一支一支點檢：和剛才那筆一樣，按一下就填好，直接看下一筆', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：手機點檢')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('滅火器', { exact: true }).click()
    await page.locator('.card', { hasText: '3F-01' }).click()
    const panel = page.locator('.panel'), title = panel.getByRole('heading', { level: 2 })
    await panel.getByRole('button', { name: '今天' }).click()
    await panel.getByRole('button', { name: '存好，看下一筆' }).click()
    await expect.poll(() => title.innerText()).toBe('3F-02')
    const left = async () => Number(/還有 (\d+) 筆/.exec(await panel.locator('header').innerText())?.[1]), before = await left()
    // 剛才只改了日期，就只帶日期。
    await panel.getByRole('button', { name: '↻ 照剛才那筆填：上次點檢「2026/12/28」' }).click()
    expect(await panel.getByLabel('上次點檢').inputValue()).toBe('2026/12/28')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-walk.png` })
    await panel.getByRole('button', { name: '存好，看下一筆' }).click()
    await expect.poll(() => title.innerText()).toBe('3F-03')
    // 看得到還剩幾筆，做一筆少一筆。
    expect(await left()).toBe(before - 1)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-same.png` })
    // 沒有要改的，直接跳過。
    await panel.getByRole('button', { name: '下一筆', exact: true }).click()
    await expect.poll(() => title.innerText()).toBe('3F-04')
    const { rows } = await world.pool.query(`select "編號" as k from public."滅火器" where "上次點檢" = '2026-12-28' order by 1`)
    expect(rows.map((r) => r.k)).toEqual(['3F-01', '3F-02'])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機卡片勾選好幾筆，一次改兩欄，再看還有哪些沒做', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：手機點檢')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('滅火器', { exact: true }).click()
    // 還有幾筆沒做直接看得到。
    await page.getByText('這個月還有 30 筆沒點檢。').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-left.png` })
    // 同一天點檢的日期都一樣，不是重複登記。
    await page.locator('.card').first().waitFor()
    expect(await page.getByText('要不要只記一次').count()).toBe(0)
    await page.getByPlaceholder(/搜尋/).first().fill('3F')
    await page.getByRole('button', { name: '選取', exact: true }).click(); await page.getByLabel('全選這 9 筆，一起改或刪').check()
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth)
    await page.getByText('已選取 9 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-picked.png` })
    expect(await wide()).toBe(390)
    await page.getByRole('button', { name: '一起修改' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '狀態' }).click()
    await dialog.getByLabel('9 筆的「狀態」都改成').click()
    await dialog.locator('.choices li', { hasText: '正常' }).click()
    await dialog.getByRole('button', { name: '＋ 同時再改一欄' }).click()
    await dialog.getByRole('button', { name: '上次點檢' }).click()
    await dialog.getByRole('button', { name: '今天' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-two.png` })
    expect(await wide()).toBe(390)
    await dialog.getByRole('button', { name: '改 9 筆' }).click()
    await page.getByText('已改好 9 筆的「狀態」、「上次點檢」').waitFor()
    const { rows: [done] } = await world.pool.query(`select count(*)::int as n from public."滅火器" where "狀態" = '正常' and "上次點檢" = '2026-12-28'`)
    expect(done.n).toBe(9)
    await page.getByRole('button', { name: '復原' }).last().click()
    await expect.poll(async () => (await world.pool.query(`select count(*)::int as n from public."滅火器" where "上次點檢" = '2026-12-28'`)).rows[0].n).toBe(0)
    // 還沒做的直接篩出來，不必自己相減。
    await page.getByPlaceholder(/搜尋/).first().fill('')
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.popover, .ideas').getByRole('button', { name: '上次點檢' }).first().click()
    await page.getByRole('button', { name: '這個月還沒有的' }).click()
    await page.getByText('共 30 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-filter.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('排輪值：照原本的間隔和順序接著排，排的時候或排好以後都能對調', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：排輪值')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  const right = () => task.check(world.pool, { answer: '張家豪', downloads: [] } as unknown as Parameters<typeof task.check>[1])
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '值日表' }).first().click()
    await page.getByText('目前排到 2026/12/21').waitFor()
    await page.getByRole('button', { name: '接著往下排' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('次，到 2027/03/15').waitFor()
    await dialog.getByRole('button', { name: '2027/02/08 和下一次對調' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-series.png` })
    await dialog.getByRole('button', { name: '新增 12 筆' }).click()
    await page.getByText('已新增 12 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-series2.png` })
    expect(await right()).toBeNull()
    // 排好以後再對調回來。
    for (const day of ['2027/02/08', '2027/02/15']) await page.getByRole('row', { name: day }).getByRole('checkbox').check()
    await page.getByRole('button', { name: '對調「值日生」' }).click()
    await page.getByText('已把這兩筆的「值日生」對調').waitFor()
    expect(await right()).toContain('有 2 週不對')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('各單位回報：欄位名稱不同也直接選對清冊，新的一欄打開就看得到', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：各單位回報')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '設備清冊' }).first().click()
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).first().click()
    await page.locator('#pasted').fill(task.clipboard!)
    await page.getByRole('heading', { name: '建議放進「設備清冊」' }).waitFor()
    await page.getByRole('button', { name: /^新增「狀況」欄位/ }).click()
    await page.getByText('修改了 15 筆').waitFor()
    const head = page.getByRole('columnheader', { name: '狀況' })
    await expect.poll(async () => { const b = (await head.boundingBox())!; return b.x + 60 < 1200 }).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-units.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('收回條：打錯一個字、多寫幾個字、同名的，問過才算', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：收回條')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '員工名冊' }).first().click()
    // 先用篩選貼名單的人，也走得到核對；名字是一行一個。
    await page.getByRole('button', { name: '篩選' }).click()
    await page.locator('.field-choices button', { hasText: '姓名' }).click()
    await page.locator('.against input').focus()
    await page.evaluate((text) => { const data = new DataTransfer(); data.setData('text', text); document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) }, task.clipboard!)
    await page.getByRole('button', { name: /個裡面誰沒找到/ }).click()
    await page.getByRole('heading', { name: '匯入、核對「員工名冊」' }).waitFor()
    await page.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('匯入、核對名單').click()
    await page.locator('#pasted').fill(task.clipboard!)
    await page.getByRole('button', { name: /^只核對/ }).waitFor()
    const tally = page.getByRole('region', { name: '對照名單' }), unsure = tally.getByRole('group')
    await tally.getByText('1 個不在這張表').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-reply.png` })
    expect(await unsure.getByRole('checkbox').count()).toBe(4)
    await unsure.getByRole('checkbox', { name: /陳怡君.*業務部/ }).check()
    for (const name of [/已交紙本/, /庭」/]) await unsure.getByRole('checkbox', { name }).check()
    // 用的字跟著去年那一欄。
    await tally.getByLabel('新欄位的名稱').fill('今年回條')
    await page.getByRole('button', { name: '標記 48 筆' }).click()
    await page.getByText('已標記 41 筆「已繳」、7 筆「未繳」').waitFor()
    expect(await task.check(world.pool, { answer: '7 個，廠商趙先生', downloads: ['x'] } as unknown as Parameters<typeof task.check>[1])).toBeNull()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('年底盤點：貼上掃到的編號，沒掃到的也一次標好，可以復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：年底盤點')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  const count = async (value: string, field = '盤點結果') => (await world.pool.query(`select count(*)::int as n from public."資產清冊" where "${field}" = $1`, [value])).rows[0].n
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '資產清冊' }).first().click()
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).first().click()
    await page.locator('#pasted').fill(task.clipboard!)
    const tally = page.getByRole('region', { name: '對照名單' })
    await tally.getByText('2 個不在這張表').waitFor()
    await tally.getByText('FA-0977').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tally.png` })
    // 只盤一層樓時，其他樓層不會被當成沒盤到。
    await tally.getByLabel('這次核對的範圍').selectOption({ label: '只有「2 樓」' })
    await tally.getByRole('heading', { name: '不在名單上的 1 筆' }).waitFor()
    await tally.getByLabel('這次核對的範圍').selectOption('')
    await page.getByRole('button', { name: '標記 64 筆' }).click()
    await page.getByText('已標記 59 筆「已盤到」、5 筆「未盤到」').waitFor()
    await page.getByText('FA-1007').first().waitFor()
    expect(await page.getByText('FA-1001', { exact: true }).count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tallied.png` })
    expect([await count('已盤到'), await count('未盤到')]).toEqual([59, 5])
    // 復原以後沒有「未盤到」的了，篩選也拿掉，不會像資料不見。
    await page.getByRole('button', { name: '復原' }).first().click()
    await page.getByText('FA-1001', { exact: true }).first().waitFor()
    expect(await count('未盤到')).toBe(0)
    await page.keyboard.press('Control+y')
    await expect.poll(async () => [await count('已盤到'), await count('未盤到')]).toEqual([59, 5])
    // 再盤一次：寫在同一欄，先說會換掉上次的結果。
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).first().click()
    await page.locator('#pasted').fill('FA-1007\nFA-1020\nFA-1021')
    await tally.getByText('已經有 59 筆填過').waitFor()
    await tally.getByLabel('不在名單上的填什麼').selectOption('')
    await page.getByRole('button', { name: '標記 3 筆' }).click()
    await page.getByText('標記 3 筆「已盤到」').waitFor()
    expect(await count('已盤到')).toBe(62)
    await page.getByRole('button', { name: '復原' }).first().click()
    await page.getByText('已復原').waitFor()
    expect(await count('已盤到')).toBe(59)
    // 也可以改成新增資料。
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).first().click()
    await page.locator('#pasted').fill('FA-1001\nFA-1002\nFA-9999')
    await page.getByRole('button', { name: /更新進表格/ }).click()
    await page.getByRole('button', { name: '新增 1 筆' }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('交接給別人：找一次名字，好幾張表一起換，結案的先不勾，可以復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：交接給別人')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  const answer = { answer: String(HARDER_FACTS.handed), downloads: [] } as unknown as Parameters<typeof task.check>[1]
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '找所有表格' }).first().click()
    await page.getByLabel('在所有表格裡找').fill('林雅婷')
    await page.getByRole('button', { name: '全部交給別人' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('有 3 筆看起來已經結束').waitFor()
    await dialog.getByLabel('交給誰').click()
    await dialog.locator('.choices li', { hasText: '陳冠宇' }).click()
    await dialog.getByText(`一共換 ${HARDER_FACTS.handed} 筆`).waitFor()
    expect((await dialog.boundingBox())!.x).toBeGreaterThan(100)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-hand.png` })
    await dialog.getByRole('button', { name: `換 ${HARDER_FACTS.handed} 筆` }).click()
    await page.getByText(`已經把 ${HARDER_FACTS.handed} 筆的「林雅婷」換成「陳冠宇」`).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-handed.png` })
    expect(await task.check(world.pool, answer)).toBeNull()
    await page.getByText('看起來都已經結束，多半不用換').waitFor()
    // 復原後重新找得慢一點時，也要等找到了才能再換，不然會漏掉幾張表。
    await page.route(/\/find\b/, async (route) => { await new Promise((done) => setTimeout(done, 1500)); await route.continue() })
    await page.getByRole('button', { name: '復原' }).click()
    await page.getByText('已復原').waitFor()
    expect((await world.pool.query(`select count(*)::int as n from public."設備保管" where "保管人" = '林雅婷'`)).rows[0].n).toBe(9)
    // 名單裡沒有的人，先加進選項再換。
    await page.getByRole('button', { name: '全部交給別人' }).click()
    await dialog.getByLabel('交給誰').click()
    await page.keyboard.type('新同事')
    await dialog.locator('.choices').getByText(/新增.*新同事/).click()
    await dialog.getByRole('button', { name: `換 ${HARDER_FACTS.handed} 筆` }).click()
    await page.getByText('換成「新同事」').waitFor()
    expect((await world.pool.query(`select count(*)::int as n from public."合約追蹤" where "承辦人" = '新同事'`)).rows[0].n).toBe(5)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('把選項改成已經有的名稱，就併成一種，資料一起改', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '設備', fields: ['名稱', '類別'], kinds: ['text', 'select'], rows: [['A', '筆電'], ['B', 'NB'], ['C', '筆記型電腦'], ['D', '螢幕']] })
  const kinds = async () => (await world.pool.query(`select "類別" as k from public."設備" order by id`)).rows.map((r) => r.k)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備', { exact: true }).click()
    await page.getByRole('columnheader', { name: '類別' }).getByRole('button', { name: '類別' }).click()
    await page.getByRole('button', { name: '改名稱、類型或選項' }).or(page.getByRole('menuitem', { name: '改名稱、類型或選項' })).click()
    const inputs = page.locator('dialog input')
    for (const old of ['NB', '筆記型電腦']) {
      const n = await inputs.evaluateAll((all, v) => all.findIndex((e) => (e as HTMLInputElement).value === v), old)
      await inputs.nth(n).fill('筆電')
    }
    await page.getByText('「NB」會併進「筆電」、「筆記型電腦」會併進「筆電」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-mergeopt.png` })
    await page.locator('dialog').getByRole('button', { name: '儲存' }).click()
    await page.getByText('共改了 2 筆').waitFor()
    expect(await kinds()).toEqual(['筆電', '筆電', '筆電', '螢幕'])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('單筆資料填到一半：關掉、上一頁、重新整理、換一筆或換表格都留著，可以繼續填', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '設備', fields: ['名稱', '說明'], kinds: ['text', 'longtext'], rows: [['甲', '舊的'], ['乙', ''], ['丙', '']] })
  const notes = async () => (await world.pool.query(`select "說明" as t from public."設備" order by id`)).rows.map((r) => r.t)
  for (const phone of [false, true]) {
    const page = await world.open(browser, { phone })
    try {
      page.setDefaultTimeout(5000)
      const open = async (name: string) => { if (phone) await page.locator('.card-title', { hasText: name }).click(); else await page.getByRole('row', { name }).getByRole('button', { name: '打開' }).click() }
      const panel = page.locator('.panel'), text = panel.getByLabel('說明')
      const back = async () => {
        await page.getByText('「甲」有還沒儲存的內容').waitFor()
        await page.getByRole('button', { name: '繼續填' }).click()
        await panel.getByText('還沒儲存的內容').waitFor()
        expect(await text.inputValue()).toBe('寫了很長的說明')
      }
      await page.locator('.sidebar').getByText('設備', { exact: true }).click()
      await open('甲')
      await text.fill('寫了很長的說明')
      await panel.getByLabel('關閉').click()
      await back()
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-draft${phone ? '-m' : ''}.png` })
      await page.reload()
      await back()
      await page.goBack()
      if (await page.locator('.home').count() && phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
      if (!(await page.getByText('「甲」有還沒儲存的內容').count())) await page.locator('.sidebar').getByText('設備', { exact: true }).click()
      await back()
      if (!phone) {
        await open('乙')
        await page.getByText('「甲」有還沒儲存的內容').waitFor()
        expect(await text.inputValue()).toBe('')
        await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
        await page.getByText('「設備」的「甲」有還沒儲存的內容').waitFor()
        await page.getByRole('button', { name: '繼續填' }).click()
        await expect.poll(() => text.inputValue()).toBe('寫了很長的說明')
        await panel.getByRole('button', { name: '儲存' }).click()
        await expect.poll(async () => (await notes())[0]).toBe('寫了很長的說明')
        await world.pool.query(`update public."設備" set "說明" = '舊的' where "名稱" = '甲'`)
      } else {
        await panel.getByRole('button', { name: '不要了，看原本的' }).click()
        expect(await text.inputValue()).toBe('舊的')
        await panel.getByLabel('關閉').click()
      }
      await panel.waitFor({ state: 'detached' })
      expect(await page.getByText('還沒儲存的內容').count()).toBe(0)
    } finally { await page.context().close() }
  }
  await world.close()
})

test('把採購連到廠商後，直接加上金額合計；只算今年時名稱跟著改', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：沒有往來的廠商')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('採購紀錄', { exact: true }).click()
    await page.getByRole('columnheader', { name: '廠商' }).getByRole('button', { name: '廠商' }).click()
    await page.getByText('改成從另一張表挑選').click()
    await page.getByText('改成用挑的', { exact: true }).click()
    await page.getByRole('button', { name: '在「廠商名冊」顯示各有幾筆' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-money.png` })
    await page.getByRole('button', { name: '顯示合計金額' }).click()
    await page.getByText('「廠商名冊」多了「採購金額合計」').waitFor()
    await page.getByRole('link', { name: '打開「廠商名冊」' }).click()
    await page.getByRole('columnheader', { name: '採購金額合計' }).getByRole('button', { name: '採購金額合計' }).click()
    await page.getByText('修改怎麼算、名稱').click()
    await page.getByLabel('算哪一段時間的').selectOption({ label: '只算今年的' })
    await expect.poll(() => page.locator('dialog').getByLabel('名稱').inputValue()).toBe('今年採購金額合計')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-period.png` })
    await page.locator('dialog').getByRole('button', { name: '儲存' }).click()
    await page.getByRole('columnheader', { name: '今年採購金額合計' }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('左側清單：分組大家一樣、可以收起來和拖進去，只能看的人只能釘選；手機也做得到', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('PUT', '/groups', { tables: ['專案', '工作'], group: '案子' })
  await world.call('POST', '/tables', { name: '範本-請假', fields: [{ name: '名稱', kind: 'text' }] })
  const page = await world.open(browser)
  const shot = async (p: Page, name: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
  try {
    page.setDefaultTimeout(5000)
    const side = page.locator('.sidebar'), group = side.getByRole('region', { name: '案子' })
    await side.getByRole('region', { name: '範本' }).getByText('範本-請假', { exact: true }).waitFor()
    // 拖進別的一組，再拖出來。
    await side.getByText('客戶', { exact: true }).dragTo(group.getByText('專案', { exact: true }))
    await group.getByText('客戶', { exact: true }).waitFor()
    await group.getByText('客戶', { exact: true }).click()
    await shot(page, 'groups')
    // 收起來時，正在看的那張還在，重新打開也記得。
    await group.getByRole('button', { name: /^案子/ }).click()
    await group.getByText('專案', { exact: true }).waitFor({ state: 'detached' })
    await group.getByText('客戶', { exact: true }).waitFor()
    await page.waitForLoadState('networkidle'); await page.reload()
    await side.getByRole('region', { name: '範本' }).waitFor()
    await group.getByRole('button', { name: /^案子/ }).and(page.locator('[aria-expanded=false]')).waitFor()
    // 改名後還是收著；拆掉後表格都還在。
    await side.getByRole('button', { name: '「案子」這一組的選項' }).click(); await shot(page, 'group-menu')
    await page.getByText('改名', { exact: true }).click()
    await page.getByRole('textbox', { name: '名稱' }).fill('手上的事'); await page.keyboard.press('Enter')
    const renamed = side.getByRole('region', { name: '手上的事' })
    await renamed.locator('[aria-expanded=false]').first().waitFor()
    await side.getByRole('button', { name: '「客戶」的選項' }).click(); await shot(page, 'table-menu')
    // 再按一次「⋯」就關掉。
    await side.getByRole('button', { name: '「客戶」的選項' }).click()
    await side.locator('.menu').waitFor({ state: 'detached' })

    const reader = await world.open(browser, { as: 'view', phone: true })
    reader.setDefaultTimeout(5000)
    const list = reader.locator('.sidebar')
    await list.getByRole('region', { name: '手上的事' }).waitFor()
    expect(await list.getByRole('button', { name: /這一組的選項/ }).count()).toBe(0)
    await list.getByRole('button', { name: '「工作」的選項' }).tap(); await shot(reader, 'phone-menu')
    expect(await list.locator('.menu').innerText()).not.toContain('分組')
    await reader.getByText('釘選到最上面', { exact: true }).tap()
    await list.getByRole('list', { name: '你釘選的表格' }).getByText('工作', { exact: true }).waitFor(); await shot(reader, 'phone')
    // 只影響自己。
    await page.reload(); await renamed.waitFor()
    expect(await side.getByRole('list', { name: '你釘選的表格' }).count()).toBe(0)
    await side.getByRole('button', { name: '「手上的事」這一組的選項' }).click()
    await page.getByText('拆掉這一組', { exact: true }).click()
    await renamed.waitFor({ state: 'detached' })
    for (const name of ['專案', '工作', '客戶']) await side.getByText(name, { exact: true }).waitFor()
  } finally { await world.close() }
})

test('不知道在哪張表：找遍所有表格，看一筆再回來；結果太多時按條件縮小', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await world.pool.query(`insert into 專案 (名稱, 客戶, 狀態, 預算) select '巡檢 ' || i, 1 + i % 4, (array['規劃中', '進行中', '已完成'])[1 + i % 3], i from generate_series(1, 60) i`)
  const page = await world.open(browser, { as: 'view' })
  try {
    page.setDefaultTimeout(5000)
    await page.keyboard.press('Control+k')
    const box = page.getByLabel('在所有表格裡找')
    await box.fill('山海')
    await page.locator('.find-row a', { hasText: '山海精機' }).first().waitFor()
    await page.locator('.find-others').getByRole('button', { name: /專案/ }).waitFor()
    // 打錯字時說清楚沒有，再列很像的。
    await box.fill('三海精雞')
    await page.getByText('表裡都沒有「三海精雞」。').waitFor()
    await page.locator('.find-row h3 a', { hasText: '山海精機' }).click()
    await page.getByRole('heading', { name: '客戶' }).waitFor()
    await page.locator('.panel').getByText('示範聯絡人 A').waitFor()
    await page.goBack()
    await page.getByText('表裡都沒有「三海精雞」。').waitFor()
    expect(await box.inputValue()).toBe('三海精雞')

    // 看過的下次不用再找；常用的釘選起來，換電腦也在。
    await box.fill('')
    const recent = page.getByRole('region', { name: '最近看過的' })
    await recent.getByRole('link', { name: /山海精機/ }).click()
    await page.locator('.panel').getByRole('button', { name: '☆ 釘選' }).click()
    await page.locator('.panel').getByRole('button', { name: '★ 已釘選' }).waitFor()
    await page.keyboard.press('Control+k'); await box.fill('')
    await page.getByRole('region', { name: '釘選的', exact: true }).getByRole('link', { name: /山海精機/ }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-shelf.png` })
    // 左邊一直看得到，不必記得去哪裡找。
    const side = page.locator('.sidebar').getByRole('region', { name: '釘選的資料' })
    await side.getByRole('link', { name: /山海精機/ }).waitFor()
    await page.getByRole('button', { name: '取消釘選「山海精機」' }).click()
    await side.waitFor({ state: 'detached' })
    await recent.getByRole('link', { name: /山海精機/ }).waitFor()

    await box.fill('巡檢')
    await page.getByRole('button', { name: /看全部 60 筆/ }).click()
    const bar = page.getByRole('region', { name: '縮小範圍' })
    await bar.getByRole('button', { name: /^進行中/ }).click()
    await page.getByText('共 20 筆').waitFor()
    await bar.locator('.picked', { hasText: '狀態：進行中' }).getByRole('button', { name: '拿掉這個條件' }).click()
    await page.getByText('共 60 筆').waitFor()

    // 找到的內容在右邊看不到的欄位時，說出是哪一欄。
    await world.pool.query(`alter table 客戶 add 欄一 text, add 欄二 text, add 欄三 text, add 欄四 text, add 欄五 text, add 欄六 text, add 存放處 text; update 客戶 set 存放處 = '四樓' where 名稱 = '山海精機'`)
    await page.goto(world.origin); await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.getByLabel('搜尋這張表').fill('四樓')
    await page.getByText('「四樓」在右邊的「存放處」。').waitFor()
    await page.getByRole('button', { name: '移過去看' }).click()
    await expect.poll(() => page.locator('.grid tbody mark').first().evaluate((m) => m.getBoundingClientRect().right < innerWidth)).toBe(true)
    await page.locator('.sidebar').getByText('專案', { exact: true }).click()

    // 建議才讀到一半又打了別的字，畫面不能壞掉。
    await page.evaluate(() => {
      const real = Response.prototype.json
      Response.prototype.json = async function () { if (this.url.endsWith('/narrow')) { await new Promise((r) => setTimeout(r, 400)); throw new DOMException('', 'AbortError') } return real.call(this) }
    })
    await page.getByLabel('搜尋這張表').fill('巡'); await page.waitForTimeout(350)
    await page.getByLabel('搜尋這張表').fill('巡檢 1'); await page.waitForTimeout(700)
    await page.getByLabel('搜尋這張表').fill('')

    // 在一張表裡找不到，可以直接改到所有表格找。
    await page.getByLabel('搜尋這張表').fill('安和診所')
    await page.getByLabel('搜尋這張表').fill('聯絡人 D')
    await page.getByRole('button', { name: /到所有表格找/ }).click()
    await page.locator('.find-row a', { hasText: '青田學苑' }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('要處理的：可疑的在原地改、一次改完、標成對的；看得到別人改了什麼，都做完就說沒有了', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '備品', fields: [{ name: '料號', kind: 'text' }, { name: '廠商', kind: 'text' }, { name: '單價', kind: 'number' }] })
  await world.pool.query(`insert into 備品 (料號, 廠商, 單價) select 'M-' || lpad(i::text, 4, '0'), (array['山海精機', '青田電子'])[1 + i % 2], 100 + i from generate_series(1, 200) i`)
  await world.pool.query(`update 備品 set 廠商 = '山海 精機' where id in (4, 6, 8)`)
  await world.pool.query(`update 備品 set 單價 = 99000 where id = 20; update 備品 set 料號 = 'M-O030' where id = 30; update 備品 set 單價 = 88000 where id = 40`)
  const page = await world.open(browser, { as: 'edit' })
  try {
    page.setDefaultTimeout(5000)
    await world.call('POST', '/tables/備品/changes', { update: [{ id: '50', values: { 廠商: '安和科技' } }] })
    await page.getByRole('button', { name: '要處理的' }).click()
    const card = (title: RegExp) => page.locator('.todo-card', { hasText: title })
    await page.getByText(/^看過/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-todo.png` })
    await page.getByText(/4 項可能有錯/).waitFor()
    await card(/不同寫法/).getByRole('button', { name: '3 筆都改成「山海精機」' }).click()
    await page.getByText('已改成「山海精機」').waitFor()
    expect((await world.pool.query(`select from 備品 where 廠商 = '山海 精機'`)).rowCount).toBe(0)
    await card(/不同寫法/).getByRole('button', { name: '復原', exact: true }).click()
    await expect.poll(async () => (await world.pool.query(`select from 備品 where 廠商 = '山海 精機'`)).rowCount).toBe(3)
    await card(/不同寫法/).getByRole('button', { name: '3 筆都改成「山海精機」' }).click()
    await card(/寫法和其他筆不一樣/).getByRole('button', { name: '改成「M-0030」' }).click()
    const price = card(/「單價」和平常差很多/)
    await price.locator('li', { hasText: '99,000' }).getByText('可能多打了 3 個 0').waitFor()
    await price.locator('li', { hasText: '99,000' }).getByRole('button', { name: '加進要問人的', exact: true }).click()
    await page.getByText('有 1 項要先問人').waitFor()
    await page.getByRole('button', { name: '複製這份清單' }).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('備品：M-0020（廠商 山海精機） 的「單價」是「99,000」，可能多打了 3 個 0')
    await price.locator('li', { hasText: '99,000' }).getByRole('button', { name: /改成別的|自己改/ }).click()
    await page.locator('#todo-value').fill('120'); await page.keyboard.press('Enter')
    await price.locator('li', { hasText: '88,000' }).getByRole('button', { name: '這是對的' }).click()
    await page.getByText('今天沒有要處理的了').waitFor()
    expect((await world.pool.query(`select 單價::int as v from 備品 where id in (20, 40) order by id`)).rows.map((r) => r.v)).toEqual([120, 88000])
    await page.getByRole('region', { name: '別人改了什麼' }).getByText('安和科技').waitFor()
    await page.getByRole('button', { name: '都看過了' }).click()
    await page.getByText(/以後，沒有別人改過/).waitFor()
    await page.reload()
    await page.getByText('今天沒有要處理的了').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('要處理的：點內容或說明，直接到那一筆的那一格並標出來；資料很多、欄位很多也看得到', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const extra = Array.from({ length: 14 }, (_, i) => `說明欄${i + 1}`)
  await world.call('POST', '/tables', { name: '零件', fields: [{ name: '品名', kind: 'text' }, ...extra.map((name) => ({ name, kind: 'text' })), { name: '代號', kind: 'text' }] })
  await world.pool.query(`insert into 零件 (品名, 代號) select '零件' || i, 'part' || (100 + i) from generate_series(1, 260) i`)
  await world.pool.query(`update 零件 set 代號 = 'part1234' where id = 171; update 零件 set 代號 = 'part5678' where id = 5`)
  const page = await world.open(browser, { as: 'edit' })
  try {
    page.setDefaultTimeout(5000)
    /** 捲進來了，沒有被旁邊的單筆資料或固定的欄位蓋住。 */
    const inSight = (at: ReturnType<Page['locator']>) => at.evaluate((el) => {
      const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
      return !!hit && (el === hit || el.contains(hit))
    })
    const arrives = async (name: string, value: string) => {
      await page.locator('.panel h2', { hasText: name }).waitFor()
      const cell = page.locator('.grid td.selected')
      await expect.poll(() => cell.textContent()).toContain(value)
      await expect.poll(() => inSight(cell)).toBe(true)
      const field = page.locator('.panel .record-field[data-pointed]')
      expect(await field.locator('label').first().textContent()).toContain('代號')
      expect(await inSight(field)).toBe(true)
    }
    await page.getByRole('button', { name: '要處理的' }).click()
    const line = (name: string) => page.locator('.todo-card li', { hasText: name })
    await line('part1234').getByText('數字多了 1 個').click()
    await arrives('零件171', 'part1234')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-todo-cell.png` })
    await page.goBack()
    await line('part5678').getByRole('link', { name: 'part5678' }).click()
    await arrives('零件5', 'part5678')
    await page.goBack()
    await line('part1234').getByRole('link', { name: '零件171', exact: true }).click()
    await arrives('零件171', 'part1234')
    // 重新整理、關掉右邊以後，還是停在那一頁。
    await page.reload()
    await arrives('零件171', 'part1234')
    await page.getByRole('button', { name: '關閉', exact: true }).click()
    await page.locator('.panel').waitFor({ state: 'detached' })
    expect(await page.locator('.pager').textContent()).toContain('2 / 3')
    expect(await inSight(page.locator('.grid td.selected'))).toBe(true)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('每週第一次打開就先整理好上週的變化；被清掉的看得到原本是什麼，按一下改回', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '料號', fields: [{ name: '編號', kind: 'text' }, { name: '窗口', kind: 'text' }, { name: '單價', kind: 'number' }, { name: '版本', kind: 'text' }] })
  await world.pool.query(`insert into 料號 (編號, 窗口, 單價, 版本) select 'P-' || lpad(i::text, 4, '0'), (array['王小明', '林美玲'])[1 + i % 2], 1000 + i * 40, 'v' || i % 7 from generate_series(1, 200) i`)
  const page = await world.open(browser, { as: 'edit' })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '要處理的' }).waitFor()
    expect(await page.getByText('上週整理好了').count()).toBe(0)
    for (const [id, values] of [['1', { 窗口: null }], ['2', { 窗口: null }], ['3', { 單價: '11200' }], ['4', { 版本: 'v9' }]] as const) await world.call('POST', '/tables/料號/changes', { update: [{ id, values }] })
    await world.call('POST', '/tables/料號/rows', { values: { 編號: 'P-0201', 窗口: '王小明', 單價: '1500', 版本: 'v1' } })
    await world.pool.query(`update tabloom.history set at = at - interval '7 days'`)
    await page.reload()
    await page.locator('.sidebar').getByLabel('上週整理好了').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-weekly-side.png` })
    await page.getByRole('button', { name: /要處理的/ }).click()
    const week = page.getByRole('region', { name: '每週整理' })
    await week.getByText('新增 1 筆、修改 4 筆').first().waitFor()
    await week.getByRole('link', { name: 'P-0201' }).waitFor()
    await page.getByText(/^看過/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-weekly.png` })
    const cleared = page.locator('.todo-card', { hasText: '「窗口」被清空了' })
    await cleared.locator('li', { hasText: 'P-0001' }).getByRole('button', { name: '改回「林美玲」' }).click()
    await expect.poll(async () => (await world.pool.query('select 窗口 from 料號 where id = 1')).rows[0].窗口).toBe('林美玲')
    await cleared.locator('li', { hasText: 'P-0002' }).getByRole('button', { name: '這是對的' }).click()
    await page.locator('.todo-card', { hasText: '差了好幾倍' }).getByText('可能多打了 1 個 0').waitFor()
    await week.getByRole('button', { name: '前一週' }).click()
    await week.getByText(/沒有變/).waitFor()
    // 看過就不再提醒，但隨時可以打開來看。
    await page.reload()
    await week.getByRole('button', { name: '看改了什麼' }).waitFor()
    await page.locator('.sidebar').getByRole('button', { name: '料號', exact: true }).click()
    await page.locator('.todo').waitFor({ state: 'detached' })
    expect(await page.getByText('上週整理好了').count()).toBe(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${page.url().split('#')[0]}#${decodeURIComponent(page.url().split('#')[1]!.split('/')[0]!)}?todo=1`)
    await week.getByRole('button', { name: '看改了什麼' }).click()
    await page.getByText(/^看過/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-weekly-phone.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('月曆一個月超過 500 筆時，每一天的筆數仍然正確，打開才讀那一天的', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const rows = Array.from({ length: 900 }, (_, i) => [`通報 ${i + 1}`, `2026/12/${String(1 + (i % 30)).padStart(2, '0')}`])
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '通報', fields: ['項目', '日期'], kinds: ['text', 'date'], rows })
  await world.call('POST', '/tables/通報/views', { kind: 'calendar', name: '月曆', config: { ...emptyConfig(), by: '日期' } })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('通報', { exact: true }).click()
    await page.getByRole('button', { name: '月曆' }).click()
    const day = page.getByRole('listitem', { name: '2026/12/28', exact: true })
    await day.getByRole('button', { name: '有 30 筆' }).click()
    await expect.poll(() => day.locator('.entry').count()).toBe(30)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-month.png` })
    const early = page.getByRole('listitem', { name: '2026/12/02', exact: true }), shown = await early.locator('.entry').count()
    await early.getByRole('button', { name: `還有 ${30 - shown} 筆` }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('設備清冊的報告看全部的金額，不拿購入日期算「這個月」；右邊的清單可以搜尋', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const rows = Array.from({ length: 12 }, (_, i) => [`設備 ${String(i + 1).padStart(2, '0')}`, `2024/${String(1 + (i % 12)).padStart(2, '0')}/05`, '1000'])
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '設備清冊', fields: ['名稱', '購入日期', '金額'], kinds: ['text', 'date', 'number'], rows })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備清冊', { exact: true }).click()
    await page.getByText('＋ 圖表、日曆…').click()
    await page.locator('.layouts').getByText('報告', { exact: true }).click()
    await page.getByRole('button', { name: '建立報告' }).click()
    const sum = page.locator('.tile-number', { hasText: '12,000' })
    await sum.waitFor()
    expect(await page.locator('.tile-number', { hasText: '這個月' }).count()).toBe(0)
    await page.getByRole('button', { name: '改資料' }).click()
    await sum.locator('button').first().click()
    await page.getByLabel('找其中一筆').fill('設備 07')
    await expect.poll(() => page.locator('.edit-rows .card').count()).toBe(1)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-find.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('選項或名單改名後，提醒照樣找得到；真的拿掉的，說出少了什麼', { timeout: 30_000 }, async () => {
  const world = await newWorld({ demo: false })
  try {
    await world.call('POST', '/tables', { name: '部門', fields: [{ name: '名稱', kind: 'text' }] })
    const [sales] = [await world.call('POST', '/tables/部門/rows', { values: { 名稱: '業務部' } }), await world.call('POST', '/tables/部門/rows', { values: { 名稱: '資訊部' } })]
    await world.call('POST', '/tables', { name: '設備', fields: [{ name: '名稱', kind: 'text' }, { name: '狀態', kind: 'select', options: ['待修', '正常'] }, { name: '部門', kind: 'link', linkTable: '部門' }] })
    for (const 名稱 of ['投影機', '印表機']) await world.call('POST', '/tables/設備/rows', { values: { 名稱, 狀態: '待修', 部門: sales.id } })
    const remind = (name: string, field: string, value: string) => world.call('POST', '/tables/設備/views', { kind: 'grid', name, config: { match: 'all', filters: [{ field, op: 'is', value }], sorts: [], hidden: [], remind: true } })
    await remind('要修的', '狀態', '待修')
    await remind('業務部的', '部門', '業務部')
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    const total = page.locator('[data-guide=todo] .count')
    await page.locator('.sidebar').getByText('設備', { exact: true }).click()
    await page.getByRole('columnheader', { name: '狀態' }).getByRole('button').click(); await page.getByText('改名稱、類型或選項').click()
    await page.locator('dialog input[value="待修"]').fill('等待維修')
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await page.getByRole('gridcell', { name: '等待維修' }).first().waitFor()
    await expect.poll(() => total.textContent()).toBe('4')
    // 在名單上直接改名，另一張表的提醒不必重新整理就跟著改。
    await page.locator('.sidebar').getByText('部門', { exact: true }).click()
    await page.getByRole('columnheader', { name: '狀態' }).waitFor({ state: 'detached' })
    await page.getByRole('gridcell', { name: '業務部' }).dblclick()
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('業務一部'); await page.keyboard.press('Enter')
    await page.getByRole('gridcell', { name: '業務一部' }).waitFor()
    await page.locator('[data-guide=todo]').click(); await page.locator('.todo-card h4').getByRole('button', { name: '業務部的' }).click()
    await page.getByRole('gridcell', { name: '投影機' }).waitFor()
    expect(await total.textContent()).toBe('4')

    await world.call('PATCH', '/tables/設備/fields/狀態', { options: [{ name: '正常', was: '正常' }] })
    await world.pool.query(`update 設備 set 狀態 = '正常'`)
    await page.reload()
    await view(page, '要修的')
    await page.getByText('條件裡的「等待維修」已經不在「狀態」的選項裡').waitFor()
    expect(await page.getByText('現在沒有要處理的').count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gone.png` })
    await page.locator('.sidebar').getByText('要處理的').click()
    await page.getByText('提醒「要修的」找不到資料').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gone-todo.png` })
    await page.getByRole('button', { name: '去改條件' }).click()
    await page.getByRole('button', { name: '改條件' }).click()
    await page.getByLabel('條件', { exact: false }).first().waitFor()
  } finally {
    await world.close()
  }
})

test('在格子裡挑名單外的，對方還有必填的欄位時當場填好，格子接著填上，也能復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await TASKS.find((t) => t.id === '名單外的設備')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備外借', { exact: true }).click()
    await page.getByRole('gridcell', { name: '相機' }).dblclick()
    await page.keyboard.type('錄音筆')
    await page.getByText(/^＋ 把「錄音筆」/).click()
    const added = page.locator('.new-linked dialog')
    // 在視窗裡貼上，不會貼到表格。
    await added.getByLabel('存放地點').click()
    await page.evaluate(() => navigator.clipboard.writeText('四樓'))
    await page.keyboard.press('Control+v')
    expect(await added.getByLabel('存放地點').inputValue()).toBe('四樓')
    await added.getByLabel('類別').click(); await added.getByText('電腦', { exact: true }).click()
    await added.getByRole('button', { name: '加進去' }).click()
    await added.waitFor({ state: 'detached' })
    await page.getByRole('gridcell', { name: '錄音筆' }).waitFor()
    await expect.poll(async () => (await world.pool.query(`select d.設備名稱, d.存放地點 from public."設備外借" o join public."設備清單" d on d.id = o.設備`)).rows).toEqual([{ 設備名稱: '錄音筆', 存放地點: '四樓' }])
    await page.getByRole('button', { name: '↶ 復原' }).click()
    await page.getByRole('gridcell', { name: '相機' }).waitFor()
    // 填的時候同事也加了同名的，不會變成兩筆。
    await page.getByRole('gridcell', { name: '相機' }).dblclick()
    await page.keyboard.type('空拍機'); await page.getByText(/^＋ 把「空拍機」/).click()
    await added.getByLabel('存放地點').fill('三樓'); await added.getByLabel('類別').click(); await added.getByText('電腦', { exact: true }).click()
    await world.pool.query(`insert into public."設備清單" ("設備名稱", "類別", "存放地點") select '空拍機', "類別", '二樓' from public."設備清單" limit 1`)
    await added.getByRole('button', { name: '加進去' }).click()
    await added.getByText('已經有「空拍機」了').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-same-name.png` })
    await added.getByRole('button', { name: '用已經有的那一筆' }).click()
    await expect.poll(async () => (await world.pool.query(`select d.存放地點 from public."設備外借" o join public."設備清單" d on d.id = o.設備 where d.設備名稱 = '空拍機'`)).rows).toEqual([{ 存放地點: '二樓' }])
    expect((await world.pool.query(`select from public."設備清單" where 設備名稱 = '空拍機'`)).rowCount).toBe(1)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('單價記在別張表：一按就帶過來算好金額，那裡改了價格這裡跟著變', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const zone = { check: false, timeZone: 'Asia/Taipei' }
  await world.call('POST', '/import', { ...zone, name: '文具價目', fields: ['品名', '單價'], kinds: ['text', 'number'], rows: [['影印紙', '620'], ['資料夾', '18']] })
  await world.call('POST', '/import', { ...zone, name: '團購', fields: ['姓名', '品項', '數量'], kinds: ['text', 'text', 'number'], rows: [['王', '影印紙', '2'], ['李', '資料夾', '3'], ['張', '', '1']] })
  await world.call('POST', '/tables/團購/fields/品項/connect', { to: '文具價目', add: true, acceptLoss: 0 })
  const page = await world.open(browser)
  const column = async (name: string) => { const at = await page.getByRole('columnheader').evaluateAll((all, n) => all.findIndex((h) => h.textContent!.includes(n)), name); return page.locator('.grid tbody tr[data-id]').evaluateAll((all, i) => all.map((r) => r.children[i]!.textContent), at) }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('團購', { exact: true }).click()
    await page.getByRole('button', { name: '算出金額（數量 × 單價）' }).click()
    await page.getByText('已經加上「金額」').waitFor()
    await expect.poll(() => column('金額')).toEqual(['1,240', '54', ''])
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-amount.png` })
    await page.locator('.sidebar').getByText('文具價目', { exact: true }).click()
    await page.getByRole('gridcell', { name: '18', exact: true }).dblclick()
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('20'); await page.keyboard.press('Enter')
    await page.locator('.sidebar').getByText('團購', { exact: true }).click()
    await expect.poll(() => column('金額')).toEqual(['1,240', '60', ''])
    // 從新增欄位也做得到。
    await world.call('DELETE', '/tables/團購/fields/金額'); await world.call('PUT', '/tables/團購/fields/品項/lookups', { fields: [] })
    await page.reload()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.getByLabel('名稱').fill('小計')
    await page.getByText('＝ 數量 × 單價').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-amount2.png` })
    await page.locator('dialog button.primary').click()
    await expect.poll(() => column('小計')).toEqual(['1,240', '60', ''])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('同事同時在做：號碼不重複、合併前先看新的內容、交接時問同一格的別人、編號重複也核對得起來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const zone = { check: false, timeZone: 'Asia/Taipei' }
  await world.call('POST', '/import', { ...zone, name: '收文', fields: ['主旨', '收文號'], kinds: ['text', 'text'], rows: [1, 2, 3, 4, 5].map((n) => [`x${n}`, `收-2026-00${n}`]) })
  await world.call('POST', '/import', { ...zone, name: '廠商', fields: ['名稱', '電話'], kinds: ['text', 'text'], rows: [['大同', '02-1'], ['大同', '02-2'], ['永昌', '9']] })
  await world.call('POST', '/import', { ...zone, name: '工作表', fields: ['名稱', '負責人'], kinds: ['text', 'text'], rows: [['結帳', '王小明'], ['盤點', '王小明、李四'], ['報稅', ' 王小明 '], ['其他', '王小明明']] })
  await world.call('POST', '/import', { ...zone, name: '資產', fields: ['名稱', '編號'], kinds: ['text', 'text'], rows: ['A1', 'A10', 'A01', 'B-2', 'B2', 'C3', 'C3'].map((c, i) => [`物${i}`, c]) })
  const all = async (sql: string) => (await world.pool.query(sql)).rows.map((r) => r.v)
  const page = await world.open(browser)
  const open = (name: string) => page.locator('.sidebar').getByText(name, { exact: true }).click()
  try {
    page.setDefaultTimeout(5000)
    await open('收文')
    await page.getByText('共 5 筆').waitFor()
    await page.waitForTimeout(500)
    await world.pool.query(`insert into public."收文" ("主旨", "收文號") values ('同事', '收-2026-006')`)
    await page.locator('.grid tbody tr').last().getByRole('gridcell').first().dblclick()
    await page.keyboard.type('我的'); await page.keyboard.press('Enter')
    await page.getByText('收-2026-006 剛被同事用掉了，這一筆是 收-2026-007').waitFor()
    expect(await all(`select "收文號" as v from public."收文" order by id offset 5`)).toEqual(['收-2026-006', '收-2026-007'])

    await open('廠商')
    await page.getByText('共 3 筆').waitFor()
    for (const n of [0, 1]) await page.locator('.grid tbody input[type=checkbox]').nth(n).check()
    await page.getByRole('button', { name: '合併成一筆' }).click()
    await page.getByRole('button', { name: '02-1', exact: true }).click()
    await world.pool.query(`update public."廠商" set "電話" = '02-9999' where "電話" = '02-1'`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '合併成一筆' }).click()
    await dialog.getByText('同事把「電話」改成「02-9999」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-merge-changed.png` })
    await dialog.getByRole('button', { name: '02-9999', exact: true }).click()
    await dialog.getByRole('button', { name: '合併成一筆' }).click()
    await page.getByText('已合併成「大同」').waitFor()
    expect((await all(`select "電話" as v from public."廠商" order by 1`))).toEqual(['02-9999', '9'])

    await page.getByRole('button', { name: '找所有表格' }).first().click()
    await page.getByLabel('在所有表格裡找').fill('王小明')
    await page.getByRole('button', { name: '全部交給別人' }).click()
    await dialog.getByText('另外 1 筆同一格還寫了別人').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-hand-near.png` })
    await dialog.getByLabel('王小明、李四').check()
    await dialog.getByLabel('交給誰').click()
    await page.keyboard.type('陳新')
    await dialog.locator('.choices').getByText(/新增.*陳新/).click()
    await dialog.getByRole('button', { name: '換 3 筆' }).click()
    await page.getByText('換成「陳新」').waitFor()
    expect(await all(`select "負責人" as v from public."工作表" order by id`)).toEqual(['陳新', '陳新、李四', '陳新', '王小明明'])

    await page.keyboard.press('Escape')
    await page.reload()
    await open('資產')
    await page.getByText('更多 ⋯').first().click()
    await page.getByText('匯入、核對名單').click()
    await page.locator('#pasted').fill('A1\na10\nB2\nＣ3\nA1\nZ9')
    await page.getByText('不確定是哪一筆').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tally-twice.png` })
    expect(await page.getByRole('button', { name: /^新增 \d/ }).count()).toBe(0)
    await page.getByText('1 個不在這張表').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('預算：花掉的一筆一筆記在另一張，一按就算出還剩多少，打開看得到是哪幾筆加起來的', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const zone = { check: false, timeZone: 'Asia/Taipei' }
  await world.call('POST', '/import', { ...zone, name: '年度預算', fields: ['科目', '預算'], kinds: ['text', 'number'], rows: [['印刷', '45000'], ['差旅', '9000']] })
  await world.call('POST', '/import', { ...zone, name: '請款', fields: ['說明', '日期', '科目', '金額'], kinds: ['text', 'date', 'text', 'number'], rows: [['名片', '2026/3/1', '印刷', '1200'], ['型錄', '2026/5/2', '印刷', '30000'], ['高鐵', '2026/5/3', '差旅', '9800']] })
  await world.call('POST', '/tables/請款/fields/科目/connect', { to: '年度預算', add: true, acceptLoss: 0 })
  await world.call('PUT', '/tables/年度預算/rollups', { name: '請款金額', rollup: { table: '請款', link: '科目', total: { op: 'sum', field: '金額' } } })
  const page = await world.open(browser)
  const column = async (name: string) => { const at = await page.getByRole('columnheader').evaluateAll((all, n) => all.findIndex((h) => h.textContent!.includes(n)), name); return page.locator('.grid tbody tr[data-id]').evaluateAll((all, i) => all.map((r) => r.children[i]!.textContent), at) }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('年度預算', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.getByLabel('名稱').fill('剩下')
    await page.getByText('＝ 預算 − 請款金額').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-left.png` })
    await page.locator('dialog').getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '算出還剩多少（預算 − 請款金額）' }).click()
    await expect.poll(() => column('還剩多少')).toEqual(['13,800', '-800'])
    await page.locator('.grid tbody tr', { hasText: '印刷' }).getByText('打開').click()
    const list = page.locator('.panel .backlinks.sums li')
    await expect.poll(() => list.allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, ' ')))).toEqual(['2026/05/02 型錄 30,000', '2026/03/01 名片 1,200'])
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sums.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('兩份名單併成一份：每一欄可以選用哪一邊的，原本空白的照樣補上', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '廠商名冊', fields: ['代號', '名稱', '電話', '聯絡人'], kinds: ['text', 'text', 'text', 'text'], rows: [['V1', '永昌', '02-1', '周'], ['V2', '大同', '02-2', '郭'], ['V3', '長青', '02-3', '']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('廠商名冊', { exact: true }).click()
    await page.getByText('更多 ⋯').first().click()
    await page.getByText('匯入、核對名單').click()
    await page.locator('#pasted').fill('代號\t名稱\t電話\t聯絡人\nV1\t永昌\t04-1\t許\nV2\t大同\t02-2\t林\nV3\t長青\t02-3\t洪')
    await page.getByText('「聯絡人」有 2 筆和原本的不一樣').waitFor()
    await page.getByRole('radiogroup', { name: '「聯絡人」不一樣時' }).getByLabel('保留原本的').check()
    await page.getByText('補上原本空白的：「聯絡人」1 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sides.png` })
    await page.getByRole('button', { name: '修改 2 筆' }).click()
    await page.getByText('「電話」1 筆：永昌；「聯絡人」1 筆：長青').waitFor()
    expect((await world.pool.query(`select "電話" || "聯絡人" as v from public."廠商名冊" order by id`)).rows.map((r) => r.v)).toEqual(['04-1周', '02-2郭', '02-3洪'])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('鑰匙借用：打字選好按 Tab 不會不見；還沒還的不能再借出去', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '鑰匙借用', fields: ['鑰匙', '借用人', '借出日', '歸還日'], kinds: ['select', 'text', 'date', 'date'], rows: [['機房', '王小明', '2026/12/01', '2026/12/02'], ['倉庫', '李小華', '2026/12/03', ''], ['會議室', '陳小美', '2026/12/04', '2026/12/05']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('鑰匙借用', { exact: true }).click()
    await (await idea(page, '還沒還的不能再借出去')).click()
    await page.getByLabel(/還沒填「歸還日」的，也算還在使用中/).waitFor()
    expect(await page.locator('.between').count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-open.png` })
    await page.getByRole('button', { name: '開始擋下' }).click()
    await page.getByText('同一個「鑰匙」，還沒填「歸還日」之前不能再登記，以後這樣登記會被擋下').waitFor()
    // 設好以後，外面看得出來正在擋什麼。
    await page.getByLabel('表格選項').click(); await page.getByText('避免重複或撞期（正在擋 1 種）').waitFor(); await page.keyboard.press('Escape')
    await page.locator('[data-cell="3-0"]').dblclick()
    await page.keyboard.type('機房')
    await page.keyboard.press('Tab')
    await page.keyboard.type('x')
    await page.keyboard.press('Tab')
    await expect.poll(async () => (await world.pool.query(`select "鑰匙", "借用人" from public."鑰匙借用" where id = 4`)).rows).toEqual([{ 鑰匙: '機房', 借用人: 'x' }])
    await (await idea(page, '只看還沒還的')).click()
    await page.getByText('共 2 筆').waitFor()
    await page.getByLabel('這張表還能幫你').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-back.png` })
    await expect(world.call('POST', '/tables/鑰匙借用/rows', { values: { 鑰匙: '倉庫', 借用人: 'y', 借出日: '2026-12-28' } })).rejects.toThrow(/李小華/)
    await page.getByRole('button', { name: '今天歸還' }).click()
    await expect.poll(async () => (await world.pool.query(`select "歸還日"::text as d from public."鑰匙借用" where id = 2`)).rows[0].d).toBe('2026-12-28')
    await page.getByText('全部資料', { exact: true }).click()
    await page.getByText('共 4 筆').waitFor()
    // 還了以後別人借走，再復原就會撞到；要說清楚這一步沒有成功。
    await world.pool.query(`update public."鑰匙借用" set "借出日" = '2026-12-28' where id = 4`)
    // 格子裡可能已經出現「今天歸還」，點旁邊空的地方才不會先填了今天。
    await page.locator('[data-cell="3-3"]').dblclick({ position: { x: 3, y: 3 } }); await page.keyboard.type('2026-12-29'); await page.keyboard.press('Enter')
    await expect.poll(async () => (await world.pool.query(`select from public."鑰匙借用" where id = 4 and "歸還日" is not null`)).rowCount).toBe(1)
    await world.call('POST', '/tables/鑰匙借用/rows', { values: { 鑰匙: '機房', 借用人: 'z', 借出日: '2026-12-29' } })
    await page.getByRole('button', { name: '↶ 復原' }).click()
    await page.getByText(/^沒有復原：/).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('畫面名稱取得很長時，不會蓋到旁邊的搜尋；完成的訊息第一句是粗體', { timeout: 30_000 }, async () => {
  const world = await newWorld(), page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('工作', { exact: true }).click()
    await page.getByText('篩選', { exact: true }).click(); await page.locator('.field-choices').getByText('完成').click()
    await page.getByRole('button', { name: '完成', exact: true }).last().click()
    await page.getByText('把這個畫面存起來').click(); await page.keyboard.type('還沒完成的工作，工時多的排前面，每天早上看'); await page.keyboard.press('Enter')
    await page.locator('.toast strong').getByText('已存好', { exact: true }).waitFor()
    const clear = async () => {
      const add = (await page.getByRole('button', { name: '＋ 圖表、日曆…' }).boundingBox())!, search = (await page.locator('.toolbar > .search').boundingBox())!
      expect(add.x + add.width).toBeLessThanOrEqual(search.x)
    }
    await clear()
    // 表名也長、又存了好幾個畫面時，一樣放得下。
    await page.locator('.sidebar').getByText('專案', { exact: true }).click(); await page.getByRole('heading', { name: '專案' }).waitFor()
    for (const name of ['進行中的專案，照截止日排', '業務部要追的案子']) await world.call('POST', '/tables/專案/views', { name, kind: 'grid', config: emptyConfig() })
    await world.call('PATCH', '/tables/專案', { name: '範本-專案進度與預算' })
    await page.goto(page.url().replace(/#.*/, '#')); await page.reload(); await page.locator('.sidebar').getByText('範本-專案進度與預算', { exact: true }).click()
    await page.getByRole('heading', { name: '範本-專案進度與預算' }).waitFor(); await page.waitForTimeout(300); await clear()
    // 「更多」也還在同一排，不會自己掉到下一行。
    expect(Math.abs((await page.getByLabel('表格選項').boundingBox())!.y - (await page.locator('.toolbar > .search').boundingBox())!.y)).toBeLessThan(15)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-long.png` })
  } finally { await page.close() }
})

test('畫圖時發現每月各一欄：整理好就直接接著畫，不用再找一次', { timeout: 40_000 }, async () => {
  const world = await newWorld({ demo: false })
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '部門費用', fields: ['部門', '2026/01', '2026/02', '2026/04'], kinds: ['text', 'number', 'number', 'number'], rows: [['業務部', '1', '2', '3'], ['研發部', '4', '5', '6']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    // 少了三月，系統才不會在匯入時就自己改好。
    await page.locator('.sidebar').getByText('部門費用', { exact: true }).click()
    await page.getByText('＋ 圖表、日曆…').click(); await page.locator('.layouts').getByText('圖表', { exact: true }).click()
    await page.getByRole('button', { name: '畫每一個月的比較' }).click()
    await page.getByRole('button', { name: '就這樣改' }).click()
    await page.getByText('要畫哪一種？').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-spread-chart.png` })
    await page.getByRole('button', { name: '建立圖表' }).click()
    await page.getByRole('button', { name: '2026/04：9' }).waitFor()
  } finally { await page.close() }
})

test('改成用挑的時，自己填的同名欄位可以一次換成帶出來的', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '名冊', fields: ['姓名', '部門'], kinds: ['text', 'text'], rows: [['王小明', '業務部'], ['李小華', '總務部'], ['陳小美', '研發部']] })
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '設備', fields: ['編號', '保管人', '部門'], kinds: ['text', 'text', 'text'], rows: [['K1', '王小明', '舊的'], ['K2', '李小華', '總務部'], ['K3', '陳小美', '研發部'], ['K4', '王小明', '業務部'], ['K5', '王小明', '業務部']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備', { exact: true }).click()
    await page.locator('.advice .primary').click()
    await page.getByText('王小明：舊的 → 業務部').waitFor()
    expect(await page.getByLabel(/換成「名冊」的/).isChecked()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-twin.png` })
    await page.locator('dialog .actions .primary').click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    await page.getByRole('gridcell', { name: '業務部' }).nth(2).waitFor()
    expect(await page.getByRole('columnheader', { name: '部門（原本填的）' }).count()).toBe(1)
    expect(await page.getByRole('button', { name: '部門', exact: true }).count()).toBe(1)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('一格寫了姓名和工號，拆成兩欄；拆不開的先列出來，也能復原', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '領用', fields: ['人員', '單位'], kinds: ['text', 'text'], rows: [['王小明（A101）', '總務'], ['李小華(A102)', '業務'], ['陳小美 （A103）', '業務'], ['林大同', '總務'], ['張三（A105）', '總務'], ['吳四（A106）', '總務']] })
  const page = await world.open(browser)
  const cells = async () => (await world.pool.query(`select * from public."領用" order by id`)).rows
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('領用', { exact: true }).click()
    await page.getByRole('button', { name: '把「人員」拆成「王小明」和「A101」兩欄' }).click()
    await page.getByText('有 1 筆拆不開，會整個留在第一段：「林大同」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-part.png` })
    await page.getByRole('button', { name: '拆開 5 筆' }).click()
    await page.getByText('「人員」拆好了，新的內容放在「工號」').waitFor()
    expect((await cells()).map((r) => [r.人員, r.工號])).toEqual([['王小明', 'A101'], ['李小華', 'A102'], ['陳小美', 'A103'], ['林大同', null], ['張三', 'A105'], ['吳四', 'A106']])
    await expect.poll(async () => (await page.getByRole('columnheader').allInnerTexts()).map((t) => t.replace(/[^一-龥]/g, '')).filter(Boolean).slice(0, 3)).toEqual(['人員', '工號', '單位'])
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-parted.png` })
    await page.locator('.toast').getByText('復原').click()
    await expect.poll(async () => (await cells())[0].人員).toBe('王小明（A101）')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('選取的幾筆看得到加起來多少，日期、金額和註記一次改完，也能只下載這幾筆', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '合約', fields: ['名稱', '到期日', '金額'], kinds: ['text', 'date', 'number'], rows: [['影印機', '2027/1/5', '1000'], ['飲水機', '2027/1/20', '2000.5'], ['保全', '2027/6/1', '3000']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('合約', { exact: true }).click()
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.locator('.field-choices').getByText('到期日').click()
    await page.getByRole('button', { name: '下個月', exact: true }).click()
    await page.getByText('共 2 筆').waitFor()
    await page.getByLabel(/全選/).first().check()
    await page.getByText('「金額」合計 3,000.5').waitFor()
    await page.getByRole('button', { name: '一起修改' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '到期日' }).click()
    await dialog.getByLabel('調整多少').fill('1')
    await dialog.getByRole('button', { name: '＋ 同時再改一欄' }).click()
    await dialog.getByRole('button', { name: '金額' }).click()
    await dialog.getByLabel('調整多少').fill('3')
    await dialog.getByLabel('算完四捨五入到').selectOption('0')
    await dialog.getByRole('button', { name: '＋ 同時再改一欄' }).click()
    await dialog.getByText('「到期日」往後移 1 年').waitFor()
    await dialog.getByText('「金額」調高 3%').waitFor()
    await dialog.getByRole('button', { name: '＋ 新增一欄做記號' }).click()
    await dialog.getByLabel('新欄位的名稱').fill('續約')
    await dialog.getByLabel('2 筆的「續約」都改成').fill('已續約')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-renew.png` })
    await dialog.getByRole('button', { name: '改 2 筆' }).click()
    await page.getByText('已改好 2 筆的「到期日」、「金額」、「續約」，現在只列出這 2 筆').waitFor()
    await page.getByRole('button', { name: '剛改的 2 筆' }).waitFor()
    if (process.env.SHOT) await page.waitForTimeout(600).then(() => page.screenshot({ path: `${process.env.SHOT}-kept.png` }))
    await page.locator('td', { hasText: '已續約' }).nth(1).waitFor()
    expect(await page.getByText('有新的內容').count()).toBe(0)
    expect((await world.pool.query(`select "到期日"::text as d, "金額"::text as n, "續約" as m from public."合約" order by id`)).rows)
      .toEqual([{ d: '2028-01-05', n: '1030', m: '已續約' }, { d: '2028-01-20', n: '2061', m: '已續約' }, { d: '2027-06-01', n: '3000', m: null }])
    await page.getByText('「金額」合計 3,091').waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載這 2 筆' }).last().click()])
    expect(file).toBeTruthy()
    await page.getByText('已下載「合約（選取的 2 筆）.xlsx」，共 2 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-picked.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('核對名單時，只有「未領」的欄位會配好「已領」，也能自己打別的寫法', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '領鞋', fields: ['工號', '姓名', '安全鞋'], kinds: ['text', 'text', 'select'], rows: [['A101', '王小明', '未領'], ['A102', '李小華', '未領'], ['A103', '陳小美', '未領']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('領鞋', { exact: true }).click()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('匯入、核對名單').click()
    await page.locator('#pasted').fill('A101\nA103')
    const dialog = page.getByRole('region', { name: '對照名單' })
    if (process.env.SHOT) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.SHOT}-list.png` }))
    expect(await dialog.getByLabel('寫在哪一欄').inputValue()).toBe('安全鞋')
    expect(await dialog.getByLabel('不在名單上的填什麼').inputValue()).toBe('')
    expect(await dialog.getByLabel('在名單上的填什麼', { exact: true }).inputValue()).toBe('已領')
    expect(await dialog.getByText('會換成這次的結果').count()).toBe(0)
    await dialog.getByLabel('在名單上的填什麼', { exact: true }).selectOption('自己打…')
    await dialog.getByLabel('在名單上的填什麼', { exact: true }).fill('領走了')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-own.png` })
    await page.getByRole('button', { name: /^標記/ }).click()
    await page.getByText('已標記 2 筆「領走了」。不在名單上的沒有動，還有 1 筆是「未領」。').waitFor()
    expect((await world.pool.query(`select "安全鞋" as s from public."領鞋" order by id`)).rows.map((r) => r.s)).toEqual(['領走了', '未領', '領走了'])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('會議紀錄整段貼進待辦：分成負責人、事項、期限，狀態一次填好', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：會議紀錄變待辦')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('待辦事項', { exact: true }).click()
    // 直接貼在表格最下面的空白列。
    await page.locator('[data-cell="9-0"]').click()
    await page.evaluate((text) => { const data = new DataTransfer(); data.setData('text/plain', text); document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) }, task.clipboard!)
    await page.getByText('每一行已經分成「負責人、事項、期限」').waitFor()
    await page.getByLabel('「狀態」都填').selectOption('進行中')
    await page.getByText('3 欄已對好').or(page.getByText('4 欄已對好')).waitFor()
    if (process.env.SHOT) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.SHOT}-minutes.png` }))
    await page.getByRole('button', { name: '新增 9 筆' }).click()
    await page.getByText('新增了 9 筆').waitFor()
    const { rows } = await world.pool.query(`select "事項" as t, "負責人" as w, "期限"::text as d, "狀態" as s from public."待辦事項" order by id desc limit 1`)
    expect(rows).toEqual([{ t: '急救箱補貨', w: '周明華', d: '2027-01-21', s: '進行中' }])
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('一人好幾張證照：一按就看到每個人的某一種到哪一天，篩得出還沒有的', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：誰還沒有證照')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('證照紀錄', { exact: true }).click()
    await page.getByText('要不要改成用挑的').waitFor()
    await page.locator('.banner, .advice, section').filter({ hasText: '要不要改成用挑的' }).getByRole('button').first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /改成|儲存|確定/ }).last().click()
    await dialog.waitFor({ state: 'detached' })
    await page.locator('.sidebar').getByText('同仁名單', { exact: true }).click()
    await page.getByRole('button', { name: '看每一筆的「急救人員」到哪一天' }).click()
    await page.getByText('「同仁名單」多了「急救人員最晚的有效期限」').waitFor()
    if (process.env.SHOT) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.SHOT}-latest.png` }))
    await page.locator('td [data-minus]').first().waitFor()
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.locator('.field-choices').getByText('急救人員最晚的有效期限').click()
    await page.getByRole('button', { name: '還沒填的', exact: true }).click()
    await page.getByText('共 9 筆').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('值班表：說得出是哪一天的誰，月曆直接翻到有班的那個月，卡片寫的是值班人', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：排好的班要換')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('一月值班', { exact: true }).click()
    for (const day of ['2027/01/05', '2027/01/12']) await page.locator('tr').filter({ hasText: day }).getByRole('checkbox').check()
    await page.getByRole('button', { name: '一起修改' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('2027/01/05 江柏宇、2027/01/12 石冠廷').waitFor()
    await dialog.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '對調「值班人」' }).click()
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.field-choices').getByText('值班人').click()
    await page.locator('.condition input').fill('戴詠宇')
    await page.getByRole('option', { name: /戴詠宇/ }).or(page.locator('.condition').getByText('戴詠宇', { exact: true })).first().waitFor()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '＋ 從哪一天起' }).click()
    await page.locator('.condition input[type=date]').fill('2027-01-20')
    await page.getByText('共 4 筆').waitFor()
    await page.getByRole('button', { name: '把「戴詠宇」換成別人…' }).click()
    await dialog.getByLabel('交給誰').fill('范詠廷')
    await dialog.getByText('＋').first().click()
    await dialog.getByText('2027/01/20 以前的 5 筆不換').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-hand.png` })
    await dialog.getByRole('button', { name: '換 4 筆' }).click()
    await page.getByText('已經把 4 筆的「戴詠宇」換成「范詠廷」').waitFor()
    await page.getByText('共 31 筆').waitFor()
    await page.getByRole('button', { name: '用日曆看「日期」' }).click()
    await page.getByRole('button', { name: '建立日曆' }).click()
    await page.getByText(/2027 年 1 月/).first().waitFor()
    await page.locator('.entry strong').getByText('石冠廷', { exact: true }).first().waitFor()
    expect(await page.locator('.entry strong').getByText('未命名').count()).toBe(0)
    expect(await page.locator('.entry[data-hue]').count()).toBeGreaterThan(20)
    if (process.env.SHOT) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.SHOT}-duty.png` }))
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('旅遊報名：圖上點出來的名單直接下載；只看每組數字時，合計排在組名旁邊', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：旅遊報名一直改')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('旅遊報名', { exact: true }).click()
    await (await idea(page, '算出「總人數」（含本人）')).click()
    await page.getByText('已經加上「總人數」').waitFor()
    await page.getByRole('button', { name: '分組', exact: true }).click()
    await page.locator('.field-choices').getByText('上車地點').click()
    await page.setViewportSize({ width: 860, height: 760 })
    await page.locator('tr.group').first().waitFor()
    await page.locator('.grid').evaluate((e) => { e.scrollLeft = 999 })
    await page.getByLabel('只看每組的筆數與合計').check()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.locator('.grid').evaluate((e) => e.scrollLeft)).toBe(0)
    await page.setViewportSize({ width: 1200, height: 760 })
    await expect.poll(() => page.locator('thead th').count()).toBe(4)
    expect((await page.locator('thead th').allInnerTexts()).slice(1, 3).join(' ')).toMatch(/姓名[\s\S]*總人數/)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stops.png` })
    await page.goto(page.url())
    await page.getByRole('button', { name: /圖表、日曆/ }).click()
    await page.getByRole('button', { name: /^圖表/ }).click()
    if (process.env.SHOT) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SHOT}-new.png` }))
    await page.getByRole('button', { name: /建立圖表/ }).click()
    // 視窗裡的預覽也有同樣的長條，等它關掉再按。
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.locator('[role=img] [role=button], .chart [role=button], .chart button.bar').first().click()
    await page.getByRole('button', { name: /^下載這 \d+ 筆$/ }).click()
    await page.getByRole('button', { name: /^已下載「.+」，共 \d+ 筆$/ }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-pick.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('比價：加了記號欄接著打勾、填數量，不說有新的內容', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：比價選廠商')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('報價比較', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('選用')
    await dialog.getByLabel('類型').selectOption('checkbox')
    await dialog.getByRole('button', { name: '新增' }).last().click()
    await dialog.waitFor({ state: 'detached' })
    let seen = false
    for (let i = 0; i < 26; i++) {
      if (i < 4) await page.locator("td[data-kind=checkbox]").nth(i * 2).click()
      await page.waitForTimeout(500)
      if (await page.getByText('有新的內容').count()) { seen = true; console.log('NEWS', i); break }
    }
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-bid.png` })
    expect(seen).toBe(false)
    // 整欄空白的備註不佔位置，單價才不會被擠出去。
    const note = await page.locator('th', { hasText: '備註' }).boundingBox()
    expect(note!.width).toBeLessThan(150)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('比價：挑出每個品項最低的單價，整批打勾；金額自動選對算式，主管打開不用捲動', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：比價選廠商')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('報價比較', { exact: true }).click()
    const add = async (name: string, kind: string) => {
      await page.getByRole('button', { name: '＋ 新增欄位' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('名稱').fill(name)
      if (kind) await dialog.getByLabel('類型').selectOption(kind)
      if (!kind) expect(await dialog.locator('select').evaluateAll((all) => all.map((x) => (x as HTMLSelectElement).value))).toContain('數量')
      await dialog.getByRole('button', { name: '新增' }).last().click()
      await dialog.waitFor({ state: 'detached' })
    }
    await add('選用', 'checkbox')
    await add('數量', 'number')
    await add('金額', '')
    // 每一欄都放得下，不用左右捲。
    expect(await page.locator('.grid').evaluate((g) => g.scrollWidth - g.clientWidth)).toBeLessThanOrEqual(1)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-fit.png` })
    // 還沒篩選時先問交期，不會挑到太晚才送來的。
    await page.getByRole('button', { name: '挑出每個「品項」最低的「單價」' }).click()
    await page.getByRole('dialog').getByLabel('交期天數不超過').fill('14')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask.png` })
    await page.getByRole('dialog').getByRole('button', { name: '挑選' }).click()
    await page.getByText(/^已選好 6 筆：每個「品項」「交期天數」不超過 14，/).waitFor()
    await page.getByText('已選取 6 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-low.png` })
    const picked = await page.locator('tbody tr:has(td input:checked)').allInnerTexts()
    expect(picked.length).toBeGreaterThan(0)
    expect(picked.some((t) => /\b21\b/.test(t))).toBe(false)
    await page.getByRole('button', { name: '取消選取' }).click()
    // 先篩交期再挑也可以，合計也看得到。
    await page.getByLabel('「金額」的合計').selectOption('sum')
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.field-choices').getByRole('button', { name: '交期天數' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-days.png` })
    const amount = await page.locator('td.total').last().boundingBox(), plus = await page.locator('th.add').boundingBox()
    expect(amount!.x + amount!.width).toBeLessThanOrEqual(plus!.x + 2)
    await page.locator('select', { hasText: '小於或等於' }).first().selectOption({ label: '小於或等於' })
    await page.keyboard.type('14')
    await page.getByRole('button', { name: /^從這 16 筆挑出每個「品項」最低的「單價」$/ }).click()
    await page.getByText(/^已選好 \d+ 筆/).waitFor()
    await page.getByText('已選取 6 筆').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('客訴：篩出還沒結案的，一按就看到誰手上最多', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：客訴拖了多久')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('客訴紀錄', { exact: true }).click()
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.field-choices').getByRole('button', { name: '狀態' }).click()
    await page.getByText('只看還沒「已結案」的').click()
    await page.getByRole('button', { name: /^從這 \d+ 筆看每個「負責人」有幾筆$/ }).click()
    // 只是要知道幾筆，清單還在原本的樣子。
    await page.getByRole('status', { name: '每個「負責人」有幾筆' }).getByRole('button', { name: '湯子晴 5' }).waitFor()
    expect(await page.locator('tr.group').count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-lead.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('存起來的畫面可以讓大家下次打開就先看到，之後照他自己上次看的', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：客訴拖了多久')!.before!(world.call, world.pool)
  const page = await world.open(browser), other = await world.open(browser, { as: 'view' })
  let another: Page | undefined
  try {
    for (const p of [page, other]) p.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('客訴紀錄', { exact: true }).click()
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.field-choices').getByRole('button', { name: '狀態' }).click()
    await page.getByText('只看還沒「已結案」的').click()
    await page.getByRole('button', { name: '把這個畫面存起來' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('還沒結案')
    await dialog.getByText('大家下次打開這張表，先看到這個').click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-first.png` })
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.waitFor({ state: 'detached' })
    await other.reload()
    const open = () => other.locator('.sidebar').getByText('客訴紀錄', { exact: true }).click()
    await open()
    await other.getByText('共 9 筆').waitFor()
    // 自己切到全部資料以後，下次就停在那裡，換一台電腦也一樣。
    await view(other, '全部資料')
    await other.getByText('共 26 筆').waitFor()
    await other.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await other.getByText('共 26 筆').waitFor({ state: 'detached' })
    await open()
    await other.getByText('共 26 筆').waitFor()
    another = await world.open(browser, { like: other })
    await another.locator('.sidebar').getByText('客訴紀錄', { exact: true }).click()
    await another.getByText('共 26 筆').waitFor()
  } finally {
    await page.context().close()
    await other.context().close()
    await another?.context().close()
    await world.close()
  }
})

test('改成用挑的：同名但意思不同的欄位（單位是部門，不是支、包）先不帶過來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const zone = { check: false, timeZone: 'Asia/Taipei' }
  await HARDER.find((t) => t.id === '難題：文具團購')!.before!(world.call, world.pool)
  await world.call('POST', '/import', { ...zone, name: '團購', fields: ['單位', '姓名', '品項', '數量'], kinds: ['text', 'text', 'text', 'number'],
    rows: Array.from({ length: 8 }, (_, i) => [['總務部', '業務部', '資訊部'][i % 3], `同事${i + 1}`, ['影印紙', '資料夾'][i % 2], '2']) })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('團購', { exact: true }).click()
    await page.locator('th', { hasText: '品項' }).locator('button').last().click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-unit.png` })
    await page.getByText('改成從另一張表挑選').click()
    await page.getByLabel('從哪張表挑選').selectOption('文具價目')
    const unit = page.getByRole('dialog').getByRole('checkbox', { name: '單位' })
    await unit.waitFor()
    await expect.poll(() => unit.isChecked()).toBe(false)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-unit.png` })
    await page.getByText('怎麼辦？').waitFor({ state: 'detached' })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('貼上訂單：品項對得上價目表就直接接起來，金額一按就有，合計自己出現', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：文具團購')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill(task.clipboard as string)
    await page.getByText('建好就會接起來').waitFor()
    expect(await page.getByLabel('「品項」的類型').inputValue()).toBe('join')
    await page.getByLabel('新表的名稱').fill('團購')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-join.png` })
    await page.getByRole('button', { name: /^建立並放入/ }).click()
    await page.getByRole('columnheader', { name: /單價/ }).waitFor()
    await page.getByRole('button', { name: '算出金額（數量 × 單價）' }).click()
    await page.getByText('已經加上「金額」').waitFor()
    await page.locator('td.total', { hasText: /加總 [\d,]+/ }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-join2.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('貼上的一欄都是另一張表的編號時也直接接起來，建好後寫的是名稱', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '零件', fields: ['料號', '品名', '安全庫存'], kinds: ['text', 'text', 'number'], rows: [['P-100', '葉輪', '20'], ['P-101', '軸封', '30'], ['P-102', '泵殼', '5'], ['P-103', '底座', '8']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill('單號\t用料\t領用數\t領用人\nL-1\tP-100\t2\t王小明\nL-2\tP-101\t4\t陳美玲\nL-3\tp-100\t1\t王小明\nL-4\tP-103\t6\t林志成')
    await page.getByText('「用料」裡的編號都在「零件」這張表，建好就會接起來').waitFor()
    await page.getByLabel('新表的名稱').fill('領料')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-code.png` })
    await page.getByRole('button', { name: /^建立並放入/ }).click()
    await page.getByRole('columnheader', { name: /安全庫存/ }).waitFor()
    expect((await world.pool.query('select l.單號, p.品名 from 領料 l join 零件 p on p.id = l.用料 order by 1')).rows.map((r) => r.品名)).toEqual(['葉輪', '軸封', '葉輪', '底座'])
    expect((await world.pool.query('select count(*)::int as n from 零件')).rows[0].n).toBe(4)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('貼上新座位：直接更新、自動對到座位，先說那個位子現在是誰坐', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：搬座位')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('座位表', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill(task.clipboard as string)
    await page.getByText('「座位」的 B-05 現在是「方思妤」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-seat.png` })
    await page.getByRole('button', { name: '先不改「余若華」' }).click()
    await page.getByText('「座位」的 B-05 現在是').waitFor({ state: 'detached' })
    // 沒有要搬的，列出來的是現在的座位。
    await page.locator('.paste-table tr', { hasText: '余若華' }).getByText('A-10').waitFor()
    await page.getByRole('button', { name: '修改 9 筆' }).click()
    await page.getByText(/^修改了 9 筆|修改了 9 筆/).first().waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('貼上實盤數量：認得出是庫存表，沒有的品號先問，沒數到的不算成短少', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：實際數量貼回')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill(task.clipboard as string)
    await page.getByText('建議放進「零件庫存」').waitFor()
    await page.getByRole('button', { name: /^新增「實盤數量」欄位/ }).click()
    await page.getByText('表裡沒有「P-1999」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-count.png` })
    // 還有要決定的，按鈕直接帶過去，不是一顆不能按的「修改」。
    await page.getByRole('button', { name: /^看要決定的/ }).waitFor(); expect(await page.getByRole('button', { name: /修改 24 筆/ }).count()).toBe(0)
    await page.getByRole('button', { name: '不要新增' }).click()
    await page.getByRole('button', { name: '修改 24 筆' }).click()
    await page.getByText(/沒有放進來的：P-1999/).waitFor()
    await page.getByText(/表裡還有 4 筆不在這份名單上/).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-told.png` })
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('差異')
    await dialog.getByText('＝ 實盤數量 － 帳上數量').waitFor()
    expect(await dialog.getByLabel(/有一格空白就先不算/).isChecked()).toBe(true)
    await dialog.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '算出差多少（實盤數量 − 帳上數量）' }).click()
    await page.getByText('已經加上「差異」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-diff.png` })
    const { rows } = await world.pool.query(`select count("差異")::int as n, min("差異")::int as low from public."零件庫存"`)
    expect(rows[0]).toEqual({ n: 24, low: -12 })
    await page.getByRole('button', { name: '只看不一樣的，少最多的在前面' }).click()
    await page.getByText('共 6 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gap.png` })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('供應商評鑑：照比重算總分，照分數分等級，去年叫 A、B、C 就照舊', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：供應商評鑑')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('供應商評鑑').click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('今年總分')
    await dialog.getByRole('button', { name: '不分比重，直接加起來' }).click()
    await dialog.getByText('＝ 品質 ＋ 交期 ＋ 服務').waitFor()
    await dialog.getByRole('button', { name: '照比重算總分' }).click()
    await dialog.getByLabel('「品質」占百分之幾').fill('50')
    await page.keyboard.press('Tab')
    await page.keyboard.type('30')
    await dialog.getByText('還差 20%').waitFor()
    await dialog.getByLabel('「服務」占百分之幾').fill('20%')
    await dialog.getByText('現在加起來 100%，剛好').waitFor()
    await dialog.getByText('宏昇精密：93 × 50% ＋ 89 × 30% ＋ 95 × 20% ＝ 92.2').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-share.png` })
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await dialog.getByLabel('名稱').fill('今年等級')
    expect(await dialog.getByLabel('看哪一欄的數字').inputValue()).toBe('今年總分')
    await dialog.getByLabel('第 1 級從幾開始').fill('90')
    await dialog.getByLabel('第 2 級從幾開始').fill('75')
    await dialog.getByText('宏昇精密：92.2 → A').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-grade.png` })
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-graded.png` })
    // 和單選一樣用挑的，也有顏色。
    await page.getByRole('button', { name: '看每個「今年等級」有幾筆' }).first().click()
    await page.getByRole('status', { name: '每個「今年等級」有幾筆' }).getByRole('button', { name: 'C 8' }).waitFor()
    await page.locator('tbody tr').nth(2).locator('.chip').nth(1).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-graded.png` })
    await page.getByRole('button', { name: '篩選' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gfilter.png` })
    const { rows } = await world.pool.query<{ g: string; n: string }>(`select "今年等級" as g, count(*)::text as n from public."供應商評鑑" group by 1 order by 1`)
    expect(rows).toEqual([{ g: 'A', n: '8' }, { g: 'B', n: '8' }, { g: 'C', n: '8' }])
  } finally { await page.context().close(); await world.close() }
})

test('零用金：每一筆算出還剩多少，補登前面的一筆，後面都跟著變', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：零用金')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('零用金').click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('餘額')
    await dialog.getByText('→ 還有 9,140').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-run.png` })
    await dialog.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '每一筆算出還剩多少' }).click()
    await page.getByText('一筆一筆往下算').waitFor()
    await page.locator('tbody tr').nth(1).getByText('9,140').waitFor()
    // 改第一筆，後面的不用重新整理就跟著變。
    await page.locator('tbody tr').first().getByText('10,000').first().click()
    await page.keyboard.type('10100')
    await page.keyboard.press('Enter')
    await page.locator('tbody tr').nth(1).getByText('9,240').waitFor()
    // 補登的排在它的日期，最後一列就是現在剩多少。
    await page.getByRole('button', { name: '＋ 新增一筆' }).click()
    await page.getByLabel('日期').last().fill('2026-12-09')
    await page.getByLabel('支出').last().fill('480')
    await page.getByRole('button', { name: '新增', exact: true }).click()
    if (process.env.SHOT) await page.waitForTimeout(1500).then(() => page.screenshot({ path: `${process.env.SHOT}-late.png` }))
    await page.locator('tbody tr').nth(17).getByText('480', { exact: true }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-left.png` })
    await page.locator('td.total', { hasText: '最後是 4,932' }).waitFor()
    await page.getByRole('button', { name: '這個月每個「類別」的「支出」' }).click()
    await page.getByRole('status', { name: '每個「類別」的「支出」' }).getByRole('button', { name: '交通 4,265' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-month.png` })
    await page.getByRole('button', { name: '收起' }).click()
    // 篩選後，最重要的那一欄還是看得到整個數字。
    await page.getByRole('button', { name: '篩選', exact: true }).click()
    await page.locator('.field-choices').getByRole('button', { name: '還剩多少' }).click()
    await page.keyboard.type('3000')
    await page.getByText('共 4 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-few.png` })
    const box = (await page.locator('tbody tr').first().locator('td').filter({ hasText: /^2,355$/ }).boundingBox())!, add = (await page.locator('tbody tr').first().locator('td').last().boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(add.x + 1)
    expect(await page.locator('td.total .hint', { hasText: '最後是' }).count()).toBe(0)
    await page.getByRole('button', { name: '回到原本的畫面' }).click()
    await (await idea(page, '每個月的報告不用重做')).click()
    await page.getByText('每月支出').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-spend.png` })
  } finally { await page.context().close(); await world.close() }
})

test('貼上「實際數量」：放在新欄位，帳面數量不會被蓋掉', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '材料', fields: ['料號', '品名', '帳面數量'], kinds: ['text', 'text', 'number'], rows: [['M-01', '螺絲', '100'], ['M-02', '墊片', '30'], ['M-03', '軸承', '12'], ['M-04', '皮帶', '7']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill('料號\t實際數量\nM-01\t91\nM-02\t30\nM-03\t12\nM-04\t9')
    await page.getByRole('button', { name: /^新增「實際數量」欄位/ }).click()
    await page.getByRole('button', { name: '算出差多少（實際數量 − 帳面數量）' }).waitFor()
    const { rows } = await world.pool.query(`select "帳面數量"::int as was, "實際數量"::int as now from public."材料" order by "料號"`)
    expect(rows).toEqual([{ was: 100, now: 91 }, { was: 30, now: 30 }, { was: 12, now: 12 }, { was: 7, now: 9 }])
  } finally { await page.context().close(); await world.close() }
})

test('改成已結案時，問一句結案日期要不要填今天', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '報修', fields: ['單號', '狀態', '結案日期'], kinds: ['text', 'select', 'date'], rows: [['R-1', '已結案', '2026-12-01'], ['R-2', '處理中', ''], ['R-3', '處理中', '']] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('報修').click()
    await page.locator('tbody tr').nth(1).getByText('處理中').dblclick()
    await page.keyboard.type('已結案')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '「結案日期」填今天' }).click()
    await page.getByText('「結案日期」填了今天').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ended.png` })
    const { rows } = await world.pool.query(`select "單號" as no, "結案日期"::text as day from public."報修" order by 1`)
    expect(rows).toEqual([{ no: 'R-1', day: '2026-12-01' }, { no: 'R-2', day: '2026-12-28' }, { no: 'R-3', day: null }])
  } finally { await page.context().close(); await world.close() }
})

test('手機上從頭做一份報告，往前移之後停在搬過去的那一張；還沒有資料的說清楚', { timeout: 40_000 }, async () => {
  const task = EDITING.find((t) => t.id === '手機做月報：從頭到放好')!, world = await newWorld()
  await task.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('部門費用', { exact: true }).first().click()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.locator('.layouts').getByText('報告', { exact: true }).click()
    await page.locator('dialog input:not([type=checkbox])').first().fill('費用月報')
    // 建立時就能決定哪一張在前；再按一次換回來。
    const order = () => page.locator('.toggle-line').allInnerTexts()
    await page.getByRole('button', { name: '把「各部門實際支出」放前面' }).click()
    expect((await order())[0]).toContain('各部門實際支出')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-new-report.png` })
    await page.getByRole('button', { name: '把「每月實際支出」放前面' }).click()
    await page.getByRole('button', { name: '建立報告' }).click()
    await page.locator('.tile-number', { hasText: '這個月' }).getByText('還沒有資料').waitFor()
    await page.getByText('2026/11、2026/12 還沒有填「實際支出」。').first().waitFor()
    await page.locator('[aria-label="2026/12：還沒填"]').first().waitFor({ state: 'attached' })
    const charts = page.locator('.tiles > .tile'), team = charts.filter({ hasText: '各部門實際支出' })
    await team.scrollIntoViewIfNeeded()
    await team.getByRole('button', { name: /的選項$/ }).click()
    const menu = page.locator('.tile-menu .popover'); await menu.waitFor(); await page.waitForTimeout(200)
    const box = (await menu.boundingBox())!, height = page.viewportSize()!.height
    expect(box.y + box.height).toBeLessThanOrEqual(height)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-menu.png` })
    await menu.getByText('往上移', { exact: true }).click()
    await expect.poll(() => charts.first().getAttribute('aria-label')).toBe('各部門實際支出')
    await page.waitForTimeout(900)
    const at = (await charts.first().boundingBox())!
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-moved.png` })
    expect(at.y).toBeGreaterThanOrEqual(0); expect(at.y + at.height).toBeLessThanOrEqual(height)
    await page.evaluate(() => scrollTo(0, 0)); await page.locator('.tile-number').first().scrollIntoViewIfNeeded()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-top.png` })
    expect(await task.check(world.pool, { answer: '資訊部' } as never)).toBeNull()
    // 往下移時，從跟它對調的那一張開始看，看得出新的順序。
    await charts.first().getByRole('button', { name: /的選項$/ }).click(); await menu.getByText('往下移', { exact: true }).click()
    await expect.poll(() => charts.first().getAttribute('aria-label')).toBe('每月實際支出'); await page.waitForTimeout(900)
    const [up, down] = [(await charts.nth(0).boundingBox())!, (await charts.nth(1).boundingBox())!]
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-down.png` })
    // 上面固定的那一排高 50。
    expect(up.y).toBeGreaterThan(50); expect(down.y).toBeLessThan(height - 60)
  } finally { await page.context().close() }
})

test('建立報告時把第二張圖放前面，做好的報告就照這個順序', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機做月報：從頭到放好')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('部門費用', { exact: true }).click()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.locator('.layouts').getByText('報告', { exact: true }).click()
    await page.getByRole('button', { name: '把「各部門實際支出」放前面' }).click()
    await page.getByRole('button', { name: '建立報告' }).click()
    await expect.poll(() => page.locator('.tiles > .tile').evaluateAll((l) => l.map((t) => t.getAttribute('aria-label')))).toEqual(['各部門實際支出', '每月實際支出'])
  } finally { await page.context().close() }
})

test('手機上改圖：每季一格、分部門、直接選到哪一天，存好後順手把名稱改對', { timeout: 40_000 }, async () => {
  const task = EDITING.find((t) => t.id === '手機改圖：換成每季、分部門')!, world = await newWorld()
  await task.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('部門費用', { exact: true }).first().click()
    await view(page, '每月支出')
    await page.getByRole('button', { name: '折線' }).click()
    await page.getByRole('button', { name: '調整這張圖' }).click()
    await page.getByLabel('多久一格').selectOption('每季')
    await page.getByLabel('分開看').selectOption('部門')
    await page.getByLabel('畫哪段時間').selectOption('自己選日期')
    const until = page.locator('.between label').nth(1).locator('input').first()
    await until.fill('2026/09/30'); await until.blur()
    await page.getByRole('heading', { name: /每季的「實際支出」加總，依「部門」/ }).getByText('2026 第 1 季 到 2026 第 3 季').waitFor()
    // 不必自己選兩次日期。
    await page.getByLabel('畫哪段時間').selectOption('全部時間'); await page.getByLabel('畫哪段時間').selectOption('2026 年 1 月到 9 月底')
    await page.getByRole('heading', { name: /每季/ }).getByText('2026 第 1 季 到 2026 第 3 季').waitFor()
    expect(await page.locator('.between').count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-open.png` })
    await page.getByRole('button', { name: '收起設定' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-quarter.png` })
    await page.getByRole('button', { name: '更新「每月支出」，大家都會看到' }).click()
    await expect.poll(async () => task.check(world.pool, { answer: `資訊部 ${await sum(world.pool)}` } as never)).toBeNull()
    await page.getByRole('button', { name: '改名「每季支出」' }).click()
    await page.getByRole('button', { name: /^換個畫面，正在看「每季支出」/ }).waitFor()
    // 換回全部時，條件就拿掉。
    await page.getByRole('button', { name: '調整這張圖' }).click()
    await page.getByLabel('畫哪段時間').selectOption('全部時間')
    await page.getByRole('heading', { name: /2026 第 4 季/ }).waitFor()
  } finally { await page.context().close() }
})
const sum = async (pool: import('pg').Pool) => Number((await pool.query(`select sum("實際支出") as n from "部門費用" where "部門" = '資訊部' and "月份" between '2026-07-01' and '2026-09-30'`)).rows[0].n)

test('手機上改月報：設預算、放進清單與別張表的圖、拿掉一張，「放好了」一直看得到', { timeout: 40_000 }, async () => {
  const task = EDITING.find((t) => t.id === '手機改月報：預算、清單、別張表的圖')!, world = await newWorld()
  await task.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('維修紀錄', { exact: true }).first().click()
    await view(page, '維修月報')
    await page.locator('.tile-number .tile-menu button').first().click(); await page.getByText('改標題、時間、單位或預算').click()
    await page.getByLabel('目標或預算').selectOption('預算或上限：不能超過'); await page.getByLabel('不能超過多少').fill('40000')
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await page.locator('.goal', { hasText: '還剩 20,850' }).waitFor()
    await page.getByRole('button', { name: '＋ 放進圖或清單' }).click()
    const picker = page.locator('.tile-picker'), done = picker.getByRole('button', { name: '放好了' })
    await picker.getByLabel('每月支出').check(); await picker.getByLabel('各地點費用').uncheck()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-picker.png` })
    await picker.locator('.tile-lists').getByLabel('還沒完成的').check()
    await picker.evaluate((el) => el.scrollTo(0, el.scrollHeight)); await page.waitForTimeout(200)
    const [bar, panel] = [(await done.boundingBox())!, (await picker.boundingBox())!]
    expect(bar.y).toBeGreaterThanOrEqual(panel.y); expect(bar.y).toBeLessThan(panel.y + 60)
    await done.click()
    await expect.poll(() => task.check(world.pool, { answer: '20850' } as never)).toBeNull()
  } finally { await page.context().close() }
})

test('報修：一按就看到還沒結案的到今天幾天，再一按只看還沒結案的，最久的在前面', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：還沒結案的拖了幾天')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備報修').click()
    await page.getByRole('button', { name: '看每一筆已經幾天' }).click()
    await page.getByText('還沒有「結案日期」的算到今天').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-age.png` })
    await page.getByRole('button', { name: '只看還沒有「結案日期」的，最久的在前面' }).click()
    await page.getByText('共 8 筆').waitFor()
    await page.getByRole('button', { name: '只看超過 30 天的' }).waitFor()
    expect(await page.locator('tbody tr').first().innerText()).toContain('M-504')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-open.png` })
    // 自己取名字新增也猜得到，而且說得出算到今天。
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('已經拖了幾天')
    expect(await dialog.getByLabel('「結案日期」還空白的，先算到今天').isChecked()).toBe(true)
    await dialog.getByText('從 報修日期 到 結案日期（還空白的算到今天） 相差多久').waitFor()
    await dialog.getByText(/到 今天 相差多久 ＝ \d+ 天/).first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-agedialog.png` })
    await dialog.getByLabel('第 1 步用什麼算').selectOption({ label: '今天' })
    await dialog.getByText('從 報修日期 到 今天 相差多久').waitFor()
  } finally { await page.context().close(); await world.close() }
})

test('停車證：每個部門各編各的，新來的一按就各自接著最後一號', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：停車證換發')!.before!(world.call, world.pool)
  await world.pool.query(`insert into public."停車證" ("姓名", "部門") values ('祝映彤', '研發部'), ('裘定邦', '業務部'), ('伍思齊', '研發部')`)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('停車證').click()
    const last = async (dept: string) => (await world.pool.query<{ n: string }>(`select "證號" as n from public."停車證" where "部門" = $1 and "證號" is not null order by 1 desc limit 1`, [dept])).rows[0]!.n
    const [rd, sales] = [await last('研發部'), await last('業務部')], after = (code: string, n: number) => `${code.slice(0, 2)}${String(Number(code.slice(2)) + n).padStart(2, '0')}`
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-codes.png` })
    await page.getByRole('button', { name: `接著編：${after(rd, 1)} 到 ${after(rd, 2)}、${after(sales, 1)}` }).click()
    await page.getByText('已編好 3 筆的「證號」').waitFor()
    // 在新增的畫面選了部門才知道是幾號。
    await page.getByRole('button', { name: '＋ 新增一筆' }).first().click()
    const panel = page.getByRole('complementary', { name: '單筆資料' })
    expect(await panel.getByLabel('證號').inputValue()).toBe('')
    await panel.getByLabel('姓名').fill('凌語晴')
    await panel.locator('.option-pills').getByRole('button', { name: '研發部' }).click()
    await expect.poll(() => panel.getByLabel('證號').inputValue()).toBe(after(rd, 3))
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-codenew.png` })
    await panel.getByRole('button', { name: '新增', exact: true }).click()
    await expect.poll(() => last('研發部')).toBe(after(rd, 3))
  } finally { await page.context().close(); await world.close() }
})

test('停車證：貼上續用名單，換車的更新、新來的加進去、不在名單上的一次改成不續', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：停車證換發')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('停車證').click()
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill(task.clipboard as string)
    await page.getByText('5 筆不在這份名單上').waitFor()
    await page.getByLabel('「狀態」改成', { exact: true }).check()
    await page.getByLabel('不在名單上的「狀態」改成').fill('不續')
    await page.getByLabel(/照「部門」接著編「證號」（凌語晴 總-08、/).waitFor()
    expect(await page.getByLabel('「狀態」填「使用中」').isChecked()).toBe(true)
    await page.getByLabel('名單上每一筆都要改成一樣的').selectOption('有效期限')
    await page.getByLabel('這 29 筆的「有效期限」都填').fill('2027-12-31')
    const go = page.getByRole('button', { name: '新增 4 筆、修改 25 筆、5 筆改成「不續」' })
    await go.waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-park.png` })
    await go.click()
    await page.getByText('不在名單上的 5 筆改成「不續」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-parked.png` })
    await page.getByText(/新增了 4 筆（凌語晴 總-08、/).waitFor()
    const { rows: news } = await world.pool.query<{ no: string }>(`select "證號" as no from public."停車證" where id > 30 order by 1`)
    expect(await task.check(world.pool, { answer: `4 個換車、5 個不續，${news.map((r) => r.no).join('、')}` } as never)).toBeNull()
    // 退一步就全部回到原本的樣子。
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await world.pool.query(`select from public."停車證" where "狀態" = '使用中' and "有效期限" = '2026-12-31'`)).rowCount).toBe(30)
  } finally { await page.context().close(); await world.close() }
})

test('儀器校驗：上次加上週期自動算下次，登記今天校驗就往後排', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：儀器什麼時候要再校驗')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('量測儀器').click()
    await page.getByRole('button', { name: '算出「下次校驗日」' }).click()
    await page.getByText('改了「上次校驗日」就跟著往後排').waitFor()
    const at = async () => (await world.pool.query<{ d: string }>(`select "下次校驗日"::text as d from public."量測儀器" where "編號" = 'T-042'`)).rows[0]!.d
    const { rows: [m] } = await world.pool.query<{ n: number }>(`select "校驗週期（月）"::int as n from public."量測儀器" where "編號" = 'T-042'`)
    await world.pool.query(`update public."量測儀器" set "上次校驗日" = '2026-08-31' where "編號" = 'T-042'`)
    expect(await at()).toBe((await world.pool.query<{ d: string }>(`select (date '2026-08-31' + make_interval(months => ${m!.n}))::date::text as d`)).rows[0]!.d)
    await (await idea(page, '過期的標成紅色')).waitFor(); await page.keyboard.press('Escape')
    await page.locator('tbody tr').first().getByText('2027/01/01').waitFor()
    // 本來就看得到新的欄位，不要把保管人捲走。
    expect(await page.getByRole('button', { name: /左邊還有/ }).count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-next.png` })
    await page.getByRole('button', { name: '只看已經過了的，最久的在前面' }).click()
    await page.getByText('共 3 筆').waitFor()
    await page.getByRole('button', { name: '回到原本的畫面' }).click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('下次送校日')
    await dialog.getByText('上次校驗日 ＋ 校驗週期（月）').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-nextdialog.png` })
    await dialog.getByLabel('第 1 步怎麼算').selectOption({ label: '到哪一天，滿幾年' })
    await dialog.getByText(/滿幾年 ＝ \d+ 年/).first().waitFor()
  } finally { await page.context().close(); await world.close() }
})

test('年資獎：一按算出年資，再照滿幾年分成金銀銅', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：年資獎')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('同仁').click()
    await page.getByRole('button', { name: '算出每個人的年資' }).click()
    await page.getByText('已經加上「年資」，每天自己更新').waitFor()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('年資獎')
    expect(await dialog.getByLabel('看哪一欄的數字').inputValue()).toBe('年資')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-medal.png` })
  } finally { await page.context().close(); await world.close() }
})

test('健檢梯次：一按就看到每一梯報了幾個、還剩幾個名額，貼上新報名的跟著變', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：健檢還剩幾個名額')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('健檢梯次').click()
    await page.getByRole('button', { name: '看每一筆還剩幾個名額' }).click()
    const dialog = page.getByRole('dialog')
    expect(await dialog.getByLabel('名稱').inputValue()).toBe('剩餘名額')
    await dialog.getByText('＝ 名額 − 健檢報名人數').waitFor()
    // 只想數有幾筆的，也可以。
    await dialog.getByRole('button', { name: '只要數有幾筆' }).click()
    await dialog.getByLabel('統計什麼').waitFor()
    await dialog.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await dialog.getByLabel('名稱').fill('還剩幾個名額')
    await dialog.getByText('65 筆都對得到').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-room.png` })
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.locator('tbody tr', { hasText: '3/3 上午' }).getByText('超收 2').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-rooms.png` })
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.locator('#pasted').fill(task.clipboard as string)
    await page.getByRole('button', { name: '新增 4 筆' }).click()
    await page.getByText('新增了 4 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-booked.png` })
    // 在最後一列直接貼，連標題一起複製的，標題不會變成一筆。
    await page.getByRole('button', { name: '復原' }).first().click()
    await page.getByText('共 65 筆').waitFor()
    await page.locator('.grid').evaluate((el) => { el.scrollTop = el.scrollHeight })
    await page.getByRole('gridcell', { name: '＋ 在這裡打字新增' }).click()
    await page.evaluate((text) => navigator.clipboard.writeText(text), task.clipboard as string)
    await page.keyboard.press('Control+v')
    await page.getByText('新增了 4 筆').waitFor()
    await page.getByText('共 69 筆').waitFor()
    expect(await task.check(world.pool, { answer: '3/2 上午、3/9 下午額滿，3/3 上午超收 2 個，3/10 上午還剩 7 個' } as never)).toBeNull()
  } finally { await page.context().close(); await world.close() }
})

test('影印費：照張數分攤，加起來剛好；改了一個部門，其他的跟著重算', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：影印費分攤')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('影印張數').click()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('分攤金額')
    await dialog.getByLabel('一共要分多少').fill('23,457')
    await dialog.getByText('行政部：1,180 → 437').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sharing.png` })
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.locator('tfoot').getByText('23,457').waitFor()
    await page.locator('tbody tr', { hasText: '倉儲部' }).getByRole('gridcell', { name: /^\d,\d{3}$/ }).first().dblclick()
    await page.keyboard.press('Control+a'); await page.keyboard.type('6420'); await page.keyboard.press('Enter')
    await page.locator('tbody tr', { hasText: '業務部' }).getByText('3,435').waitFor()
    await page.locator('tfoot').getByText('23,457').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-shared.png` })
  } finally { await page.context().close(); await world.close() }
})

test('壽星：不管哪一年生的都列出來，照幾號排，每個人的祝賀自動寫好', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const task = HARDER.find((t) => t.id === '難題：這個月的壽星')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('員工名冊').click()
    await page.getByRole('button', { name: '看這個月的壽星' }).click()
    await page.getByText(`共 ${HARDER_FACTS.born.length} 筆`).waitFor()
    const names = await page.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.textContent ?? ''))
    HARDER_FACTS.born.forEach((b, i) => expect(names[i]).toContain(b.split(' ')[0]))
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-born.png` })
    await page.getByRole('button', { name: '看下個月的壽星' }).waitFor()
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('名稱').fill('祝賀訊息')
    const words = dialog.getByLabel('要寫的文字')
    expect(await words.inputValue()).toBe('【姓名】 生日快樂！')
    await words.fill('【姓名】 生日快樂！請到福委會領取 500 元禮券。')
    // 例子是眼前的壽星，不是名冊最前面的人。
    await dialog.getByText(`${HARDER_FACTS.born[0]!.split(' ')[0]} 生日快樂！請到福委會領取 500 元禮券。`).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-words.png` })
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByText(`${HARDER_FACTS.born[0]!.split(' ')[0]} 生日快樂！請到福委會領取 500 元禮券。`).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-wished.png` })
  } finally { await page.context().close(); await world.close() }
})

test('催還通知：按欄位名稱放進文字，改了應還日期，那段話跟著變', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：催還通知')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('設備借用').click()
    await (await idea(page, '自動寫好給每個人的通知')).click()
    const dialog = page.getByRole('dialog'), words = dialog.getByLabel('要寫的文字')
    // 先寫好一整句，不想改也能用。
    expect(await words.inputValue()).toBe('【借用人】 您好，您借的「【設備】」應該在 【應還日期】 歸還，請盡快送回，謝謝。')
    await words.fill('【借用人】 您好，')
    await words.press('End')
    await words.pressSequentially('您借的')
    await dialog.getByRole('button', { name: '＋ 設備' }).click()
    await words.pressSequentially('應該在 ')
    await dialog.getByRole('button', { name: '＋ 應還日期' }).click()
    await words.pressSequentially(' 歸還。')
    expect(await words.inputValue()).toBe('【借用人】 您好，您借的【設備】應該在 【應還日期】 歸還。')
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const row = page.locator('tbody tr', { hasText: HARDER_FACTS.longer.n })
    await row.getByRole('gridcell', { name: '2026/12/', exact: false }).first().dblclick()
    await page.keyboard.press('Control+a'); await page.keyboard.type('2027/1/15'); await page.keyboard.press('Enter')
    await row.getByText(`您借的${HARDER_FACTS.longer.what}應該在 2027/01/15 歸還。`).waitFor()
    // 欄位改名，文字照樣對得上。
    expect(await world.pool.query(`select options->'text'->'parts'->0->>'field' as f from tabloom.fields where kind = 'formula'`).then((r) => r.rows[0]!.f)).toBe('借用人')
    // 已經還的不能再催。
    await page.getByRole('button', { name: '只看過期還沒還的' }).click()
    await page.getByText(`共 ${HARDER_FACTS.late.length} 筆`).waitFor()
    await page.locator('tbody tr').first().getByRole('button', { name: '複製' }).click()
    await page.getByRole('button', { name: '已複製' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sent.png` })
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(HARDER_FACTS.late[0]!.split(' ')[0])
  } finally { await page.context().close(); await world.close() }
})

test('尾牙分桌：同部門排在一起、每十個人編一桌，照桌次印出來看得懂', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：尾牙分桌')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('尾牙名單').click()
    await page.getByRole('button', { name: '每幾個人排一桌' }).click()
    const dialog = page.getByRole('dialog')
    expect(await dialog.getByLabel('新欄位的名稱').inputValue()).toBe('桌次')
    expect(await dialog.getByLabel('第一組寫成').inputValue()).toBe('第 1 桌')
    await dialog.getByLabel('每幾筆編一號').fill('10')
    expect(await dialog.getByLabel('順序').inputValue()).toBe('部門')
    await dialog.getByText('一共 7 組，最後一組 3 人').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/lots.png` })
    await dialog.getByRole('button', { name: `改 ${HARDER_FACTS.feast.n} 筆` }).click()
    await dialog.waitFor({ state: 'detached' })
    const { rows } = await world.pool.query<{ t: string; n: number; d: number }>(`select "桌次" as t, count(*)::int as n, count(distinct "部門")::int as d from public."尾牙名單" group by 1 order by 1`)
    expect(rows.map((r) => r.n)).toEqual([10, 10, 10, 10, 10, 10, 3])
    expect(Math.max(...rows.map((r) => r.d))).toBeLessThanOrEqual(2)
    // 新加的那一欄，也要真的分得開；提示不會自己消失。
    await page.getByRole('button', { name: '照「桌次」分開看' }).click()
    await page.locator('button.group-label', { hasText: '第 1 桌' }).waitFor()
    await page.getByRole('button', { name: '每桌的「葷素」各有幾份' }).click()
    // 沒有素食的桌寫 0，一張小表就能給餐廳。
    const { rows: veg } = await world.pool.query<{ t: string; n: number }>(`select "桌次" as t, (count(*) filter (where "葷素" = '素'))::int as n from public."尾牙名單" group by 1 order by 1`)
    for (const v of veg) await dialog.getByRole('row', { name: new RegExp(`^${v.t} .*\\b${v.n}\\b`) }).waitFor()
    await dialog.getByText('「素」最多的是 第 4 桌、第 5 桌，各 8 人。').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/cross.png` })
    await dialog.getByRole('button', { name: '關閉', exact: true }).last().click()
    // 只看數字的時候也印得出每一個人。
    await page.getByRole('button', { name: /^分組/ }).click()
    await page.getByLabel('只看每組的筆數與合計').check()
    await page.keyboard.press('Escape')
    await page.locator('[data-use=tools]').click(); await page.locator('[data-use=print]').click()
    expect(await dialog.getByLabel('印什麼').inputValue()).toBe('true')
    await dialog.getByText('印出63 筆', { exact: false }).or(dialog.getByText('印出 63 筆', { exact: false })).first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/lots-print.png` })
    await dialog.getByRole('button', { name: '取消' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/lots-by.png` })
  } finally { await world.close() }
})

test('旅遊收費：算出還要補多少，只寫給還沒繳清的人；在格子打等號會帶去自動計算', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：旅遊收費')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('員工旅遊').click()
    await page.locator('tbody tr').first().getByRole('gridcell').nth(3).dblclick()
    await page.keyboard.press('Control+a'); await page.keyboard.type('=C2*1650'); await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '新增自動計算' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('從哪個欄位開始算').waitFor()
    await dialog.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '算出每一筆還要補多少' }).click()
    await dialog.getByLabel('固定的數字', { exact: true }).fill('1650')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/owe.png` })
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '自動寫好給還沒繳清的人' }).click()
    expect(await dialog.getByLabel('哪幾筆要寫').inputValue()).toBe('還要補多少')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/owe-text.png` })
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const all = await world.call('POST', '/tables/員工旅遊/query', { match: 'all', filters: [{ field: '催繳通知', op: 'notEmpty' }], sorts: [], search: '', offset: 0, limit: 100 }) as { total: number }
    // 那兩位還沒登記，所以多兩個人。
    expect(all.total).toBe(HARDER_FACTS.fares.n + 2)
    // 勾起來就能登記繳清，不必自己算要填多少。
    await page.locator('tbody tr', { hasText: HARDER_FACTS.fares.paid[0]!.n }).getByRole('button', { name: '登記繳清' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/owe-grid.png` })
    await page.locator('tbody tr', { hasText: HARDER_FACTS.fares.paid[0]!.n }).getByRole('button', { name: '登記繳清' }).click()
    await page.getByText(`已登記「${HARDER_FACTS.fares.paid[0]!.n}」繳清，補了 1,650`).waitFor()
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await page.getByText('已復原', { exact: false }).waitFor()
    for (const { n } of HARDER_FACTS.fares.paid) await page.locator('tbody tr', { hasText: n }).getByRole('checkbox').first().check()
    await page.locator('.selected-rows').getByRole('button', { name: '登記繳清' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/settle.png` })
    await dialog.getByRole('button', { name: '改 2 筆' }).click()
    await dialog.waitFor({ state: 'detached' })
    for (const t of HARDER_FACTS.fares.paid) expect((await world.pool.query(`select "已繳金額"::int as v from public."員工旅遊" where "姓名" = $1`, [t.n])).rows[0].v).toBe(t.heads * 1650)
    await page.keyboard.press('Escape')
    await (await idea(page, '每個「部門」還差多少')).click()
    await page.getByText(HARDER_FACTS.fares.by[0]!.left.toLocaleString('en-US')).first().waitFor()
  } finally { await world.close() }
})

test('印報告前先看到有幾頁，和真正印出來的一樣；可以縮成一頁，或讓清單少列幾筆', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '月報印成一張紙')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  /** 瀏覽器真的排出來有幾頁。 */
  const real = async () => {
    const rows = (e: Element) => [...e.querySelectorAll('.tile-list tr')].slice(0, 6).map((r) => Math.round(r.getBoundingClientRect().height))
    const drawn = await said.innerText().then((t) => (/印/.test(t) ? page.frameLocator('.paper-view iframe').locator('.overview').first().evaluate(rows) : null))
    await page.getByRole('button', { name: '印出來' }).click()
    await page.locator('html[data-print]').waitFor({ state: 'attached' })
    // 清單每一列要和預覽一樣高，不然頁數會算錯；電腦裝的字型不同時才看得出來。
    if (drawn) {
      await page.emulateMedia({ media: 'print' })
      expect(await page.locator('.overview').first().evaluate(rows)).toEqual(drawn)
      await page.emulateMedia({ media: null })
    }
    const pages = (await page.pdf({ preferCSSPageSize: true, printBackground: true, ...(process.env.SHOT && { path: `${process.env.SHOT}-real.pdf` }) })).toString('latin1').match(/\/Type \/Page\b/g)!.length
    await page.evaluate(() => { delete document.documentElement.dataset.print; dispatchEvent(new Event('afterprint')) })
    return pages
  }
  const said = page.locator('dialog').getByRole('status'), open = page.getByRole('button', { name: '列印或存成 PDF' })
  try {
    await page.locator('.sidebar').getByText('維修紀錄', { exact: true }).click()
    await view(page, '維修月報')
    // 數字的框要包得住字，螢幕上和紙上都是。
    const inside = () => page.locator('.tile-number').first().evaluate((e) => [...e.querySelectorAll('button *')].every((x) => x.getBoundingClientRect().right <= e.getBoundingClientRect().right))
    await expect.poll(inside).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-report.png` })
    await open.click()
    await expect.poll(() => said.innerText()).toMatch(/大約 \d+ 頁/)
    expect(await inside()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-print.png` })
    const pages = Number((await said.innerText()).match(/\d+/)![0])
    expect(pages).toBeGreaterThan(1)
    expect(await page.frameLocator('.paper-view iframe').locator('.paper').count()).toBe(pages)
    // 半頁寬的圖也寫得出每一個月，最後一個月通常最要緊。
    for (const m of ['7月', '2026', '8月', '12月']) expect(await page.frameLocator('.paper-view iframe').locator('.chart text', { hasText: new RegExp(`^${m}`) }).count()).toBeGreaterThan(0)
    expect(await real()).toBe(pages)
    await open.click()
    await page.getByLabel('只印成一頁').check()
    // 清單自動少列幾筆，字才不會太小。
    await expect.poll(() => said.innerText()).toMatch(/印成 1 頁（A4），清單各列 5 筆/)
    await page.frameLocator('.paper-view iframe').getByText('依「報修日」只列出最近的 5 筆').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-print1.png` })
    expect(await real()).toBe(1)
    // 自己選多一點，也一樣印在一張。
    await open.click()
    await page.getByLabel('清單各列幾筆').selectOption('10')
    await expect.poll(() => said.innerText()).toMatch(/印成 1 頁（A4），清單各列 10 筆/)
    expect(await real()).toBe(1)
    // 換了筆數馬上就按，也會等排好才印，不會用上一次的大小。
    await open.click()
    await page.getByLabel('清單各列幾筆').selectOption('10')
    expect(await real()).toBe(1)
    // 手機上整個視窗都在畫面裡，按鈕不用捲就按得到；下次打開記得要印成一頁。
    const phone = await world.open(browser, { phone: true }); phone.setDefaultTimeout(8000)
    await phone.getByText('維修紀錄', { exact: true }).first().click()
    await view(phone, '維修月報')
    await phone.getByRole('button', { name: '其他工具' }).click(); await phone.getByRole('button', { name: '列印或存成 PDF' }).click()
    await phone.getByLabel('只印成一頁').check()
    await phone.locator('dialog').getByRole('status').getByText('清單各列 5 筆').waitFor()
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-print-phone.png` })
    const box = (await phone.getByRole('button', { name: '印出來' }).boundingBox())!, size = phone.viewportSize()!
    expect(box.x + box.width).toBeLessThanOrEqual(size.width)
    expect(box.y + box.height).toBeLessThanOrEqual(size.height)
    await phone.getByRole('button', { name: '印出來' }).click()
    await phone.locator('html[data-print]').waitFor({ state: 'attached' })
    await phone.emulateMedia({ media: 'print' })
    // 紙上不能有網頁的工具列。
    expect(await phone.getByRole('button', { name: '所有表格', exact: true }).isVisible()).toBe(false)
    await phone.emulateMedia({ media: null })
    await phone.evaluate(() => { delete document.documentElement.dataset.print; dispatchEvent(new Event('afterprint')) })
    await phone.getByRole('button', { name: '列印或存成 PDF' }).click()
    expect(await phone.getByLabel('只印成一頁').isChecked()).toBe(true)
    await phone.context().close()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機做對照表：直接選上半年，右邊的合計一直看得到，存好後篩選自己收起來', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機做對照表：每個部門每個月')!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('部門費用', { exact: true }).first().click()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.locator('.layouts').getByText('圖表', { exact: true }).click()
    await page.getByRole('button', { name: /像 Excel 的對照表/ }).click()
    await page.getByLabel('畫哪段時間').selectOption('2026 年上半年')
    await page.locator('.preview .cross tr.sum').getByText('529,200').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-cross-new.png` })
    await page.getByLabel('名稱').fill('部門月支出')
    await page.getByRole('button', { name: '建立圖表' }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    const all = page.locator('.cross tr.sum > :last-child')
    const box = (await all.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-cross.png` })
    // 三個部門都看得到，或說得出右邊還有幾欄。
    const last = (await page.locator('.cross thead th', { hasText: '業務部' }).boundingBox())!, sum = (await page.locator('.cross thead th').last().boundingBox())!
    if (last.x + last.width > sum.x + 8) await page.getByText(/右邊還有 \d 欄/).waitFor()
    const { rows: [view] } = await world.pool.query(`select config from tabloom.views where name = '部門月支出'`)
    expect(view.config.filters).toEqual([{ field: '月份', op: 'during', value: '2026 年上半年' }])
    // 篩選裡也選得到，或自己填開始與結束。
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.getByLabel('哪段時間', { exact: true }).selectOption('2026 年第 1 季')
    await page.getByRole('button', { name: /更新「部門月支出」/ }).click()
    await page.getByLabel('哪段時間', { exact: true }).waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.getByLabel('哪段時間', { exact: true }).selectOption('自己選從哪天到哪天…')
    await expect.poll(() => page.getByLabel('條件', { exact: true }).inputValue()).toBe('gte')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('有排序或搜尋時，貼上、清除、往下填與復原後那一筆留在原位，接著打的字不會進到別筆', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '零件' })
  for (const f of [{ name: '廠商', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '備註', kind: 'text' }]) await world.call('POST', '/tables/零件/fields', f)
  for (const [i, v] of ['甲', '乙', '丙', '甲', '丁'].entries()) await world.call('POST', '/tables/零件/rows', { values: { 名稱: `零件${i + 1}`, 廠商: v, 數量: i, 備註: `n${i + 1}` } })
  const all = async () => (await world.pool.query('select concat_ws(\',\', "名稱", "廠商", "數量", "備註") as t from "零件" order by id')).rows.map((r) => r.t)
  const page = await world.open(browser)
  const cell = (row: string, name: string) => page.locator('.grid tbody tr', { hasText: row }).locator('[role=gridcell]').nth(['名稱', '廠商', '數量', '備註'].indexOf(name))
  const paste = async (text: string) => { await page.evaluate((t) => navigator.clipboard.writeText(t), text); await page.keyboard.press('Control+v') }
  const search = async (text: string, count: number) => { await page.getByPlaceholder(/搜尋/).fill(text); await expect.poll(() => page.locator('.grid tbody tr[data-id]').count()).toBe(count) }
  // 每一步之間等超過重新讀取的時間，重排的話這時已經排好了。
  const type = async (text: string) => { await page.waitForTimeout(700); await page.keyboard.press('ArrowRight'); await typeText(page, text); await page.keyboard.press('Enter'); await page.waitForTimeout(700) }
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('零件', { exact: true }).click()
    await cell('零件5', '備註').waitFor()
    // 搜尋：貼上後不再符合。
    await search('甲', 2)
    await cell('零件1', '廠商').click(); await paste('乙'); await type('777')
    expect(await all()).toEqual(['零件1,乙,777,n1', '零件2,乙,1,n2', '零件3,丙,2,n3', '零件4,甲,3,n4', '零件5,丁,4,n5'])
    // 只剩一筆，清除後也不會多出一筆新的。
    await search('丁', 1)
    await cell('零件5', '廠商').click(); await page.keyboard.press('Delete'); await type('55')
    expect(await all()).toEqual(['零件1,乙,777,n1', '零件2,乙,1,n2', '零件3,丙,2,n3', '零件4,甲,3,n4', '零件5,55,n5'])
    // 排序：貼上後應該排到別的位置。
    await search('', 5)
    await page.locator('.grid thead').getByText('數量', { exact: true }).click()
    await page.locator('.popover').last().getByText(/由小到大/).first().click()
    const order = () => page.locator('.grid tbody tr[data-id]').evaluateAll((rows) => rows.map((r) => /零件\d/.exec((r as HTMLElement).innerText)![0]).join())
    await expect.poll(order).toBe('零件2,零件3,零件4,零件5,零件1')
    await cell('零件2', '數量').click(); await paste('900'); await type('貼完')
    expect((await all())[1]).toBe('零件2,乙,900,貼完')
    // 往下填，再復原：都停在同一筆。選了兩筆時，接著的動作從先點的那一筆開始，和 Excel 一樣。
    await cell('零件3', '數量').click(); await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Control+d')
    await expect.poll(async () => (await all())[3]).toBe('零件4,甲,2,n4')
    await type('填完')
    expect((await all()).filter((t) => t.includes('填完'))).toEqual(['零件3,丙,2,填完'])
    await cell('零件2', '數量').click(); await paste('1')
    await page.waitForTimeout(700); await page.keyboard.press('Control+z')
    await expect.poll(async () => (await all())[1]).toBe('零件2,乙,900,貼完')
    await type('復原完')
    expect(await all()).toEqual(['零件1,乙,777,n1', '零件2,乙,900,復原完', '零件3,丙,2,填完', '零件4,甲,2,n4', '零件5,55,n5'])
    // 真的重新排列時（例如換了排序），選到的格子跟著那一筆走。
    await cell('零件2', '備註').click()
    await page.locator('.grid thead').getByText('數量', { exact: true }).click()
    await page.locator('.popover').last().getByText(/由大到小/).first().click()
    await expect.poll(order).toMatch(/^零件2,零件1/)
    expect(await cell('零件2', '備註').getAttribute('class')).toContain('selected')
  } finally { await page.context().close(); await world.close() }
})

test('共用金鑰可以只給幾筆、幾欄；有幾欄遮住的同事看得到遮住的樣子，問問看和篩選不會提到', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '名冊', fields: [{ name: '姓名', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '手機', kind: 'text' }, { name: '月薪', kind: 'number' }] })
    for (const [姓名, 部門, 手機, 月薪] of [['林小安', '業務', '0912345678', '52000'], ['陳大文', '研發', '0922000111', '61000']]) await world.call('POST', '/tables/名冊/rows', { values: { 姓名, 部門, 手機, 月薪 } })
    const page = await world.open(browser)
    await page.getByText('邀請同事、設定權限').click()
    await page.getByText('給其他程式或 AI 使用').click()
    await page.getByLabel('給誰用').fill('客服的 AI')
    await page.locator('.audience').getByText('名冊').click()
    await page.getByLabel('「名冊」看得到哪些資料').click()
    await page.locator('dialog .field-choices').getByText('部門').click()
    await page.locator('dialog .condition').getByLabel('業務').check().catch(async () => { await page.locator('dialog .condition input').click(); await page.keyboard.type('業務'); await page.keyboard.press('Enter') })
    await page.getByText('拿到金鑰的程式看得到 1 筆').waitFor()
    await page.getByText('先全部藏起來，只開放要給的').click()
    await page.getByLabel('「姓名」看不看得到').selectOption('show')
    await page.getByLabel('「手機」看不看得到').selectOption('mask')
    await page.getByRole('button', { name: '完成' }).last().click()
    await page.getByText('部分資料，看不到「月薪」，遮住「手機」，更改').waitFor()
    await page.getByRole('button', { name: '建立金鑰' }).click()
    const token = /金鑰：(\S+)/.exec(await page.getByLabel('金鑰', { exact: true }).inputValue())![1]!
    const { rows } = await world.call('POST', '/tables/名冊/query', {}, token)
    expect(rows.map((r: { values: object }) => r.values)).toEqual([expect.objectContaining({ 姓名: '林小安', 部門: '業務', 手機: '0912-***-678' })])
    expect(JSON.stringify(rows)).not.toMatch(/月薪|52000|0912345678/)
    // 再打開來改，原本的設定還在。
    await page.getByLabel('更改「客服的 AI」的名稱與看得到的表格').click()
    await page.getByLabel('「名冊」看得到哪些資料').click()
    expect(await page.getByLabel('「手機」看不看得到').inputValue()).toBe('mask')

    const theirs = await world.open(browser, { as: 'view' })
    const { members } = await world.call('GET', '/members')
    await world.call('PUT', `/members/${members.find((m: { email: string }) => m.email === 'reader@example.com').userId}/limits/名冊`, { match: 'all', filters: [], columns: { 手機: 'mask', 月薪: 'hide' } })
    await theirs.reload()
    await theirs.locator('.sidebar').getByText('名冊').click()
    await theirs.locator('.grid').getByText('0922-***-111').waitFor()
    expect(await theirs.locator('.grid').innerText()).not.toContain('月薪')
    await theirs.getByRole('button', { name: '篩選', exact: true }).click()
    expect(await theirs.locator('.field-choices').first().innerText()).toMatch(/^(?=[^]*部門)(?![^]*手機)/)
    await theirs.getByRole('button', { name: '問問看' }).click()
    await theirs.keyboard.type('林小安的手機'); await theirs.keyboard.press('Enter')
    await theirs.getByText('可以問的有：姓名、部門。').waitFor()
  } finally { await world.close() }
})

test('貼上一整列時，遮住的欄位沒有存會說出來；在遮住的格子打字也會說原因', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '員工', fields: [{ name: '名稱', kind: 'text' }, { name: '部門', kind: 'text' }, { name: '手機', kind: 'text' }, { name: '在職', kind: 'checkbox' }] })
    for (const [名稱, 部門, 手機] of [['員一', '業務', '0912345678'], ['員二', '業務', '0922000111']]) await world.call('POST', '/tables/員工/rows', { values: { 名稱, 部門, 手機, 在職: true } })
    const page = await world.open(browser, { as: 'edit' })
    page.setDefaultTimeout(5000)
    const { members } = await world.call('GET', '/members')
    await world.call('PUT', `/members/${members.find((m: { email: string }) => m.email === 'reader@example.com').userId}/limits/員工`, { match: 'all', filters: [], columns: { 手機: 'mask' } })
    await page.reload()
    await page.locator('.sidebar').getByText('員工').click()
    const phones = async () => (await world.pool.query('select "名稱", "部門", "手機", "在職" from public."員工" order by id')).rows.map((r) => Object.values(r))
    const cell = (text: string) => page.locator('.grid td').getByText(text, { exact: true })
    const paste = async (text: string) => { await page.evaluate((t) => navigator.clipboard.writeText(t), text); await page.keyboard.press('Control+v') }
    const alert = page.locator('[role=alert]')

    await cell('員二').click()
    await paste('員二\t研發\t0999999999\t否')
    await alert.getByText('有 1 格沒有貼上，因為「手機」的內容遮住了，你不能修改。').waitFor()
    await page.getByText('修改了 1 筆').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-paste.png` })
    expect(await phones()).toEqual([['員一', '業務', '0912345678', true], ['員二', '研發', '0922000111', false]])

    // 原封不動貼回去，沒有少什麼，不用說。
    await cell('員二').click()
    await paste('員二\t業務\t0922-***-111\t否')
    await cell('研發').waitFor({ state: 'detached' })
    expect(await alert.count()).toBe(0)

    // 貼到最後面新的一列。
    await page.locator('.grid tbody tr').last().locator('td').nth(1).click()
    await paste('員三\t研發\t0933333333\t是\n員四\t研發\t0944444444\t是')
    await alert.getByText('有 2 格沒有貼上，因為「手機」的內容遮住了，你不能修改。').waitFor()
    await page.getByText('新增了 2 筆').waitFor()
    expect((await phones()).slice(2)).toEqual([['員三', '研發', null, true], ['員四', '研發', null, true]])

    for (const key of ['5', 'Delete']) {
      await cell('員一').click()
      await cell('0912-***-678').click()
      await page.keyboard.press(key)
      await alert.getByText('「手機」的內容遮住了，你不能修改。').waitFor()
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-type.png` })
      await page.reload()
    }
    await cell('0912-***-678').click()
    await paste('0900000000')
    await alert.getByText('「手機」的內容遮住了，你不能修改，所以沒有貼上。').waitFor()

    // 連標題一起貼、順序又不同時，會先給看過，那裡也要說。
    await cell('員一').click()
    await paste('手機\t部門\t名稱\n0955555555\t研發\t員五')
    await page.getByText('「手機」不會寫入，因為內容遮住了，你不能修改。').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-view.png` })

    // 匯入檔案也一樣。
    await page.getByRole('button', { name: '取消' }).click()
    await page.locator('.sidebar').getByText('員工').click()
    await page.getByText('更多 ⋯').click()
    await page.getByText('匯入、核對名單').click()
    await page.locator('.paste input[type=file]').setInputFiles({ name: 'new.csv', mimeType: 'text/csv', buffer: Buffer.from('名稱,部門,手機\n員六,研發,0966666666\n') })
    await page.getByText('「手機」不會寫入，因為內容遮住了，你不能修改。').waitFor()
    expect(await page.getByText('還沒有選要放到').count()).toBe(0)
    expect((await phones())[0]).toEqual(['員一', '業務', '0912345678', true])
  } finally { await world.close() }
})

test('登記繳清：連按兩下只記一次；同事剛改過的先不記，照最新的再確認', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '收費', fields: ['姓名', '人數', '已繳金額'], kinds: ['text', 'number', 'number'], rows: [['甲', '2', ''], ['乙', '1', '1000'], ['丙', '3', '4000'], ['丁', '', '']] })
  await world.call('PUT', '/tables/收費/formulas', { name: '還要補', formula: { first: '人數', steps: [{ op: '*', number: '1650' }, { op: '-', field: '已繳金額' }] } })
  const page = await world.open(browser)
  const paid = async () => (await world.pool.query(`select coalesce("已繳金額", 0)::int as v from public."收費" order by id`)).rows.map((r) => r.v)
  const change = (id: string, values: object) => world.call('POST', '/tables/收費/changes', { update: [{ id, values }] })
  const line = (name: string) => page.locator('tbody tr', { hasText: name })
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('收費').click()
    // 網路慢的時候，第二下會在第一次存好以前按到。
    await page.route('**/changes', async (route) => { await new Promise((done) => setTimeout(done, 300)); await route.continue() })
    await line('甲').getByRole('button', { name: '登記繳清' }).evaluate((b: HTMLButtonElement) => { b.click(); b.click() })
    await page.getByText('已登記「甲」繳清，補了 3,300').waitFor()
    await line('甲').getByRole('button', { name: '登記繳清' }).waitFor({ state: 'detached' })
    expect(await paid()).toEqual([3300, 1000, 4000, 0])
    // 人數剛從 1 改成 4：畫面上寫還差 650，其實是 5,600。
    await change('2', { 人數: '4' })
    await line('乙').getByRole('button', { name: '登記繳清' }).click()
    await page.getByText('「乙」剛被改過，現在還差 5,600，所以還沒有登記。', { exact: false }).waitFor()
    expect(await page.getByText('已登記「乙」').count()).toBe(0)
    expect(await paid()).toEqual([3300, 1000, 4000, 0])
    await line('乙').getByRole('button', { name: '登記繳清' }).click()
    await page.getByText('已登記「乙」繳清，補了 5,600').waitFor()
    // 勾選的也照最新的算，同一批再按一次不會多記。
    await change('3', { 已繳金額: '4500' })
    for (const n of ['乙', '丙']) await line(n).getByRole('checkbox').first().check()
    const dialog = page.getByRole('dialog')
    await page.locator('.selected-rows').getByRole('button', { name: '登記繳清' }).click()
    await dialog.getByRole('button', { name: '改 1 筆' }).dblclick()
    await dialog.waitFor({ state: 'detached' })
    expect(await paid()).toEqual([3300, 6600, 4950, 0])
    await page.locator('.selected-rows').getByRole('button', { name: '登記繳清' }).click()
    await dialog.getByText('選的這幾筆都已經繳清了。').waitFor()
    await dialog.getByRole('button', { name: '取消' }).click()
    // 人數空白的不知道該繳多少，不能說他繳清了。
    await line('丁').getByRole('checkbox').first().check()
    await page.locator('.selected-rows').getByRole('button', { name: '登記繳清' }).click()
    await dialog.getByText('有 1 筆算不出「還要補」', { exact: false }).waitFor()
    expect(await paid()).toEqual([3300, 6600, 4950, 0])
  } finally { await world.close() }
})

test('把有人看不到的名稱加到別張表時，先說誰會看到，確認了才能改', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '名簿', fields: [{ name: '姓名', kind: 'text' }] })
  await world.call('POST', '/tables/名簿/rows', { values: { 姓名: '林小安' } })
  await world.call('POST', '/tables', { name: '訪談', fields: [{ name: '日期', kind: 'text' }, { name: '對象', kind: 'text' }] })
  for (const 對象 of ['林小安', '陳大文']) await world.call('POST', '/tables/訪談/rows', { values: { 日期: '週一', 對象 } })
  const page = await world.open(browser)
  page.setDefaultTimeout(5000)
  try {
    await world.open(browser, { as: 'view' })
    const { members } = await world.call('GET', '/members')
    await world.call('PUT', `/members/${members.find((m: { email: string }) => m.email === 'reader@example.com').userId}/limits/訪談`, { match: 'all', filters: [], columns: { 對象: 'hide' } })
    await page.locator('.sidebar').getByText('訪談').click()
    await page.getByRole('columnheader', { name: '對象' }).getByRole('button', { name: '對象' }).click()
    await page.getByText('改成從另一張表挑選').click()
    await page.locator('dialog select').first().selectOption('名簿')
    await page.getByText('reader@example.com 會看到原本看不到的內容。').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-seen.png` })
    const go = page.getByRole('button', { name: /^改成用挑的/ })
    expect(await go.isDisabled()).toBe(true)
    // 不加過去就沒有人會多看到。
    await page.getByLabel(/把找不到的加到「名簿」/).uncheck()
    expect(await page.getByText('會看到原本看不到的內容').count()).toBe(0)
    await page.getByLabel(/把找不到的加到「名簿」/).check()
    await page.getByLabel('我知道，可以讓他們看到').check()
    await go.click()
    await page.getByText('以後這一欄從「名簿」挑選。新加了 1 筆').waitFor()
  } finally { await world.close() }
})

test('在一筆資料上留言、用 @ 提到同事：他看不到的欄位先確認過才送得出去；他從提醒打開、回覆', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  page.setDefaultTimeout(5000)
  const shot = async (p: Page, name: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
  try {
    const mate = await world.open(browser, { as: 'view', phone: true })
    mate.setDefaultTimeout(5000)
    const { members } = await world.call('GET', '/members')
    await world.call('PUT', `/members/${members.find((m: { email: string }) => m.email === 'reader@example.com').userId}/limits/客戶`, { match: 'all', filters: [], columns: { 聯絡人: 'hide' } })
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.getByLabel('打開「安和診所」').click()
    const talk = page.getByRole('region', { name: '留言' }), box = talk.getByLabel('寫留言')
    await box.click()
    await box.pressSequentially('請 @re')
    await talk.getByRole('option', { name: /reader/ }).waitFor()
    await shot(page, 'comment-pick')
    await page.keyboard.press('Enter')
    await box.pressSequentially('明天打去確認')
    expect(await box.inputValue()).toBe('請 @reader 明天打去確認')
    const send = talk.getByRole('button', { name: '送出留言' })
    expect(await send.isDisabled()).toBe(true)
    await talk.getByLabel(/reader 看不到「聯絡人」/).check()
    await shot(page, 'comment-ask')
    await send.click()
    await talk.locator('li .at').getByText('@reader').waitFor()
    expect(await box.inputValue()).toBe('')

    await mate.reload()
    await shot(mate, 'comment-mention')
    await mate.getByRole('button', { name: /me 在「安和診所」的留言提到你/ }).click()
    const theirs = mate.getByRole('region', { name: '留言' })
    await theirs.getByText('明天打去確認').waitFor()
    await theirs.getByRole('button', { name: '回覆' }).click()
    await theirs.getByLabel('寫留言').pressSequentially('好，我來打')
    await shot(mate, 'comment-reply')
    await theirs.getByRole('button', { name: '送出留言' }).click()
    await theirs.getByRole('button', { name: /^刪除留言/ }).waitFor()
    expect(await mate.getByRole('button', { name: /的留言提到你/ }).count()).toBe(0)
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await talk.getByText('好，我來打').waitFor()
    await shot(page, 'comment-back')
  } finally { await world.close() }
})

test('客戶要看訂單的金額，中間隔著合作案：按一下兩層一起加，底下改了上面跟著變', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const task = ROLES.find((t) => t.id === '角色：每家客戶一共下了多少')!
  await task.before!(world.call, world.pool)
  const page = await world.open(browser)
  page.setDefaultTimeout(5000)
  try {
    await page.locator('.sidebar').getByText('往來客戶').click()
    // 自己打名稱時，也會說不用自己填。
    await page.getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.getByLabel('名稱', { exact: true }).fill('訂單總金額')
    await page.getByRole('button', { name: '自動加總' }).click()
    await page.getByText('「合作案」會一起多一欄「訂單金額合計」').waitFor()
    await page.getByRole('button', { name: '取消' }).click()
    // 表格上方的提示按一下就好。
    await page.getByRole('button', { name: '看每一筆的「訂單」合計金額' }).click()
    await page.getByRole('columnheader', { name: '訂單金額合計' }).waitFor()
    await page.getByRole('gridcell', { name: '318,000' }).waitFor()
    expect(await task.check(world.pool, Object.assign(new Person(page), { answer: '白鷺科技 318,000 元' }))).toBeNull()
    await world.call('POST', '/tables/訂單/rows', { values: { 單號: 'SO-2001', 合作案: '1', 金額: '1000' } })
    await page.reload()
    await page.getByRole('gridcell', { name: '166,000' }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('一打開就是首頁：要做的事、常用的表和常問的問題，換一台電腦也一樣', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables/專案/views', { name: '快截止的專案', config: { match: 'all', remind: true, filters: [{ field: '截止日', op: 'within', value: '60' }], sorts: [], hidden: [] } })
  const page = await world.open(browser, { home: true })
  let another: Page | undefined, phone: Page | undefined
  try {
    page.setDefaultTimeout(5000)
    const home = page.getByRole('region', { name: '首頁', exact: true })
    // 還沒打開過任何表時，先列出有哪些表。
    await home.getByRole('region', { name: '表格', exact: true }).getByRole('button', { name: /^客戶/ }).click()
    await page.locator('.grid').waitFor()
    await page.locator('.sidebar').getByRole('button', { name: '首頁' }).click()
    await home.getByRole('region', { name: '常用的表' }).getByRole('button', { name: /^客戶/ }).waitFor()
    // 要做的事按了就去。
    await home.getByRole('region', { name: '要你做的' }).getByRole('button', { name: /快截止的專案/ }).click()
    await page.getByRole('heading', { name: '專案' }).waitFor()
    // 存一個常問的問題。
    await page.locator('.sidebar').getByRole('button', { name: '問問看' }).click()
    await page.getByLabel('想問什麼').fill('進行中的專案有哪些')
    await page.getByRole('button', { name: '問', exact: true }).click()
    await page.getByRole('button', { name: '☆ 常問這題，存起來' }).click()
    await page.getByRole('button', { name: '★ 已存成常問的' }).waitFor()
    // 改過條件以後，存的和看到的會不一樣，所以不能存。
    await page.locator('.ask-filter').first().click()
    await page.getByRole('button', { name: /常問/ }).waitFor({ state: 'detached' })
    await page.locator('.sidebar').getByRole('button', { name: '首頁' }).click()
    await home.getByRole('region', { name: '常問的問題' }).getByRole('button', { name: /進行中的專案有哪些/ }).first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-home.png` })

    another = await world.open(browser, { like: page, home: true })
    another.setDefaultTimeout(5000)
    await another.getByRole('region', { name: '常用的表' }).getByRole('button').first().waitFor()
    await another.getByRole('button', { name: /^進行中的專案有哪些/ }).click()
    await another.getByRole('heading', { name: /找到 \d+ 筆/ }).waitFor()
    await another.locator('.sidebar').getByRole('button', { name: '首頁' }).click()
    await another.getByRole('button', { name: '不再列出「進行中的專案有哪些」' }).click()
    await another.getByRole('region', { name: '常問的問題' }).waitFor({ state: 'detached' })
    await another.getByLabel('在每一張表裡找').fill('山海')
    await another.keyboard.press('Enter')
    await another.locator('.find-row a', { hasText: '山海精機' }).first().waitFor()

    phone = await world.open(browser, { like: page, home: true, phone: true })
    await phone.getByRole('region', { name: '常用的表' }).waitFor()
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-home-phone.png` })
  } finally {
    for (const p of [page, another, phone]) await p?.context().close()
    await world.close()
  }
})

test('手機：按篩選時搜尋不會跳走；填過的視窗點外面不會關掉；剛加到別張表的那一筆，在原地就能補內容', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  for (const id of ['手機查窗口', '借出新設備']) await TASKS.find((t) => t.id === id)!.before!(world.call, world.pool)
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(5000)
  const go = async (name: string) => { if (await page.locator('.sidebar[data-open="true"]').count() === 0) await page.getByRole('button', { name: '所有表格', exact: true }).click(); await page.locator('.sidebar').getByText(name, { exact: true }).click(); await page.getByRole('heading', { name }).waitFor() }
  try {
    await go('外借紀錄')
    await page.getByRole('button', { name: '新增一筆' }).click()
    const panel = page.locator('aside.panel')
    await panel.getByLabel(/借用人/).fill('周書豪')
    await panel.getByLabel(/設備/).fill('掃描器')
    await page.getByText('把「掃描器」加到「設備」').click()
    // 不用離開，就在這一格下面補新設備的類別；選了馬上存。
    const more = panel.getByRole('group', { name: '「掃描器」的其他內容' })
    await more.getByLabel('類別').click(); await more.locator('.choices').getByText('電腦', { exact: true }).click()
    await more.getByText('✓ 已存好').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-more-of.png` })
    await expect.poll(() => panel.getByLabel(/借用人/).inputValue()).toBe('周書豪')
    await panel.getByRole('button', { name: '新增', exact: true }).click()
    await expect.poll(async () => (await world.pool.query(`select d."類別" k from "外借紀錄" l join "設備" d on d.id = l."設備" where l."借用人" = '周書豪'`)).rows).toEqual([{ k: '電腦' }])

    await page.locator('.toast').click({ position: { x: 20, y: 20 } })
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.locator('.menu').getByText('新增欄位').click()
    await page.getByLabel('名稱', { exact: true }).fill('歸還日')
    await page.mouse.click(5, 5)
    await page.waitForTimeout(400)
    expect(await page.getByLabel('名稱', { exact: true }).inputValue()).toBe('歸還日')
    await page.getByRole('button', { name: '取消' }).click()

    await go('廠商窗口')
    const search = page.getByLabel('搜尋這張表'), was = (await search.boundingBox())!.y
    await page.getByRole('button', { name: '篩選' }).click()
    await page.getByRole('button', { name: '服務項目', exact: true }).click()
    await page.getByText('回到原本的畫面').or(page.locator('.condition')).first().waitFor()
    expect((await search.boundingBox())!.y).toBe(was)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('自己選顯示方式，換一台電腦也一樣；管理員設定的公司風格每個人都看得到，登入前也是', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  const opened: Page[] = [page]
  const look = (p: Page) => p.evaluate(() => {
    const s = getComputedStyle(document.documentElement), px = (e: string) => parseFloat(getComputedStyle(document.querySelector(e)!).fontSize)
    const row = document.querySelector('.grid tbody tr')
    return { scheme: s.colorScheme, accent: s.getPropertyValue('--accent').trim(), text: px('body'), row: row ? row.getBoundingClientRect().height : 0, title: document.title }
  })
  try {
    page.setDefaultTimeout(5000)
    const before = await look(page)
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByRole('button', { name: '顯示方式' }).click()
    const dialog = page.locator('dialog', { hasText: '疏密' })
    for (const name of ['深色', '特大', '寬鬆', '梅紫']) await dialog.getByRole('button', { name, exact: true }).click()
    await dialog.getByRole('button', { name: '梅紫', pressed: true }).waitFor()
    await dialog.getByRole('button', { name: '完成' }).click()
    const after = await look(page)
    expect(after.scheme).toBe('dark')
    expect(after.accent).not.toBe(before.accent)
    expect(after.text / before.text).toBeCloseTo(1.3, 1)
    expect(after.row).toBeGreaterThan(before.row * 1.3)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-dark.png` })

    const another = await world.open(browser, { like: page })
    opened.push(another)
    expect(await look(another)).toEqual(after)
    // 紙是白的，印出來永遠是淺色、標準大小。
    await another.emulateMedia({ media: 'print' })
    expect(await look(another)).toMatchObject({ scheme: 'light', text: before.text })

    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByRole('button', { name: '公司風格' }).click()
    const brand = page.locator('dialog', { hasText: '主色' })
    await brand.getByLabel('名稱').fill('山海精機')
    await brand.getByLabel('主色', { exact: true }).fill('#ff')
    await expect(brand.getByRole('button', { name: '儲存' }).isDisabled()).resolves.toBe(true)
    await brand.getByLabel('主色', { exact: true }).fill('#facc15')
    await brand.getByText('這個顏色太淺').waitFor()
    await brand.getByLabel('主色', { exact: true }).fill('#dc2626')
    await brand.getByText('和「過期、刪除」的紅色很像').waitFor()
    await brand.getByLabel('主色', { exact: true }).fill('#1d4ed8')
    await brand.getByLabel('標誌').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#1d4ed8"/></svg>') })
    await brand.getByRole('button', { name: '拿掉標誌' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-brand.png` })
    await brand.getByRole('button', { name: '儲存' }).click()
    await brand.waitFor({ state: 'detached' })
    await page.locator('.sidebar').getByText('山海精機', { exact: true }).waitFor()
    // 自己選的主題色不會被公司的主色蓋掉。
    expect((await look(page)).accent).toBe(after.accent)

    const colleague = await world.open(browser, { as: 'edit' })
    opened.push(colleague)
    colleague.setDefaultTimeout(5000)
    await colleague.locator('.sidebar .brand img').waitFor()
    const theirs = await look(colleague)
    expect(theirs).toMatchObject({ text: before.text, title: expect.stringContaining('山海精機') })
    expect([before.accent, after.accent]).not.toContain(theirs.accent)
    await expect(colleague.getByRole('button', { name: '公司風格' }).count()).resolves.toBe(0)
    if (process.env.SHOT) await colleague.screenshot({ path: `${process.env.SHOT}-colleague.png` })
    await colleague.getByRole('button', { name: /你的帳號與設定/ }).click()
    await colleague.getByRole('button', { name: '登出' }).click()
    await colleague.getByLabel('密碼').waitFor()
    await colleague.getByText('山海精機', { exact: true }).waitFor()
    if (process.env.SHOT) await colleague.screenshot({ path: `${process.env.SHOT}-signin.png` })
  } finally {
    for (const p of opened) await p.context().close()
    await world.close()
  }
})

test('這張表有多重要：負責人自己按四下設好，再指定代理人，不用等管理者', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '料號', fields: [{ name: '料號', kind: 'text' }] })
  try {
    const keeper = await world.open(browser, { as: 'edit' }), me = new Person(keeper)
    const mei = await world.open(browser, { as: 'edit', email: 'mei@example.com' })
    await keeper.reload()
    await keeper.locator('.sidebar').getByText('料號', { exact: true }).click()
    await keeper.getByLabel('表格選項').click()
    await keeper.getByRole('button', { name: /^負責人與定期確認/ }).waitFor()
    // 不是負責人的看不到這一項。
    expect(await keeper.getByRole('button', { name: /^這張表有多重要/ }).count()).toBe(0)
    await world.call('PUT', '/tables/料號/check', { every: 90, who: 'reader@example.com' })
    await keeper.reload()
    await keeper.locator('.sidebar').getByText('料號', { exact: true }).click()
    await keeper.getByLabel('表格選項').waitFor()
    const from = me.steps, dialog = keeper.getByRole('dialog')
    await me.click(keeper.getByLabel('表格選項'))
    await me.click(keeper.getByRole('button', { name: /^這張表有多重要/ }))
    await me.click(dialog.getByRole('radio', { name: /^重要/ }))
    await me.click(dialog.getByRole('button', { name: '儲存' }))
    await keeper.getByText('你改的直接生效', { exact: false }).waitFor()
    expect(me.steps - from).toBe(4)
    await keeper.getByLabel('表格選項').click()
    await keeper.getByRole('button', { name: /^這張表有多重要/ }).click()
    await dialog.getByRole('button', { name: '只管其中幾欄、誰可以同意' }).click()
    await dialog.getByLabel('mei@example.com').check()
    expect(await dialog.getByText('誰改的要先同意').count()).toBe(0)
    if (process.env.SHOT) await keeper.screenshot({ path: `${process.env.SHOT}-deputy.png` })
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.waitFor({ state: 'detached' })
    await mei.reload()
    await mei.locator('.sidebar').getByText('料號', { exact: true }).click()
    await mei.getByText('你改的直接生效', { exact: false }).waitFor()
  } finally { await world.close() }
})

test('修改要先經過同意：設定、送出、同意、退回、一次處理好幾件；同意之前表上維持原本的內容', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '料號', fields: [{ name: '料號', kind: 'text' }, { name: '韌體版本', kind: 'text' }, { name: '單價', kind: 'number' }, { name: '備註', kind: 'text' }] })
  for (const [料號, 韌體版本, 單價] of [['PN-1', 'A-2.3', '10'], ['PN-2', 'A-2.3', '20'], ['PN-3', 'B-1.8', '30'], ['PN-4', 'B-1.8', '40']]) await world.call('POST', '/tables/料號/rows', { values: { 料號, 韌體版本, 單價 } })
  const shot = async (p: Page, name: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
  const now = async () => (await world.pool.query('select "料號", "韌體版本", "單價"::text, "備註" from public."料號" order by id')).rows.map((r) => Object.values(r).map((v) => v ?? '').join(' '))
  const owner = await world.open(browser)
  try {
    const member = await world.open(browser, { as: 'edit' }), mei = new Person(member)
    for (const p of [owner, member]) p.setDefaultTimeout(8000)
    // 管理者設定：韌體版本與單價要先同意，新增也要。
    await owner.locator('.sidebar').getByText('料號', { exact: true }).click()
    await owner.getByLabel('表格選項').click()
    await shot(owner, 'menu')
    await owner.getByRole('button', { name: /^這張表有多重要/ }).click()
    const dialog = owner.getByRole('dialog')
    expect(await dialog.getByRole('radio', { name: /^一般/ }).isChecked()).toBe(true)
    await shot(owner, 'normal')
    await dialog.getByRole('radio', { name: /^重要/ }).check()
    await shot(owner, 'important')
    await dialog.getByRole('button', { name: '只管其中幾欄、誰可以同意' }).click()
    await dialog.getByLabel('只有這幾欄').check()
    for (const f of ['韌體版本', '單價']) await dialog.getByLabel(f, { exact: true }).check()
    await shot(owner, 'setup')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await owner.getByText('設定好了，同事改「韌體版本」「單價」、新增要先經過同意').waitFor()
    // 同事改：韌體版本送出，備註直接存。
    await member.reload()
    await member.locator('.sidebar').getByText('料號', { exact: true }).click()
    await member.getByText('要等 me 同意才會生效', { exact: false }).waitFor()
    const col = async (p: Page, name: string) => (await p.getByRole('columnheader').allTextContents()).findIndex((t) => t.includes(name)) - 1
    await member.getByRole('columnheader', { name: '韌體版本' }).waitFor()
    const version = await col(member, '韌體版本'), note = await col(member, '備註'), price = await col(member, '單價')
    await mei.click(mei.cell(0, version)); await mei.type('A-2.4'); await mei.press('Enter')
    await member.locator('.toast').getByText('已送出，等 me 同意才會生效').waitFor()
    await member.getByText('等同意：A-2.4').waitFor()
    await shot(member, 'sent')
    await mei.click(mei.cell(0, note)); await mei.type('試產'); await mei.press('Enter')
    await expect.poll(now).toEqual(['PN-1 A-2.3 10 試產', 'PN-2 A-2.3 20 ', 'PN-3 B-1.8 30 ', 'PN-4 B-1.8 40 '])
    // 貼上三筆：能改的馬上存，要同意的一起送出。
    await member.waitForTimeout(800)
    await member.evaluate(() => navigator.clipboard.writeText('A-2.5\t21\t急\nB-1.9\t31\t\nB-1.9\t41\t'))
    expect([price, note]).toEqual([version + 1, version + 2])
    await mei.click(mei.cell(1, version)); await mei.press('Control+v')
    await member.locator('.toast').getByText('能直接改的存好了；要同意的已送出 3 筆').waitFor()
    await expect.poll(now).toEqual(['PN-1 A-2.3 10 試產', 'PN-2 A-2.3 20 急', 'PN-3 B-1.8 30 ', 'PN-4 B-1.8 40 '])
    // 刪除與新增也要等。
    await member.getByLabel('打開「PN-4」').click()
    await shot(member, 'panel')
    await member.getByRole('button', { name: '刪除這筆' }).click()
    await member.getByText('等同意刪除').waitFor()
    // 負責人：左邊有件數，一件一件看，也能一次同意。
    await owner.evaluate(() => dispatchEvent(new Event('focus')))
    // 五件等同意，加上同事直接改了備註的一則通知。
    await owner.locator('.find-button .count').getByText('6').waitFor()
    await owner.getByText('這張表有 5 件修改等你同意', { exact: false }).waitFor()
    await shot(owner, 'marks')
    await owner.getByRole('link', { name: '去看' }).click()
    const list = owner.getByRole('region', { name: '等你同意的' })
    const item = (text: string) => list.locator('.asked').filter({ hasText: text })
    await item('「PN-3」').getByRole('button', { name: '退回' }).click()
    await owner.getByLabel('為什麼退回？').fill('單價先不要動')
    await shot(owner, 'todo')
    await owner.getByRole('button', { name: '退回給 reader' }).click()
    await item('「PN-3」').waitFor({ state: 'detached' })
    // 送出之後管理者自己改過的，要個別看過才能蓋掉。
    const { rows: [first] } = await world.pool.query<{ id: string }>(`select id::text from public."料號" where "料號" = 'PN-1'`)
    await world.call('POST', '/tables/料號/changes', { update: [{ id: first!.id, values: { 韌體版本: 'A-9' } }] })
    await owner.evaluate(() => dispatchEvent(new Event('focus')))
    await item('「PN-1」').getByText('送出的時候是「A-2.3」，後來又被改過', { exact: false }).waitFor()
    await owner.getByLabel(/^全選/).check()
    await shot(owner, 'stale')
    await owner.getByRole('button', { name: '同意選取的 3 件' }).click()
    await owner.getByText('已同意 2 件，有 1 件沒有成功', { exact: false }).waitFor({ timeout: 1500 }).catch(() => owner.getByText('已同意 3 件').waitFor())
    await item('「PN-1」').getByRole('button', { name: '還是要改' }).click()
    await item('「PN-1」').waitFor({ state: 'detached' })
    await shot(owner, 'after')
    // PN-4 又改又刪：先送的先做。
    expect(await now()).toEqual(['PN-1 A-2.4 10 試產', 'PN-2 A-2.5 21 急', 'PN-3 B-1.8 30 '])
    // 送的人看得到結果與原因。
    await member.evaluate(() => dispatchEvent(new Event('focus')))
    await member.locator('.find-button .count').getByText('1').waitFor()
    await member.locator('.find-button', { hasText: '要處理的' }).click()
    await member.getByRole('region', { name: '你送出的' }).getByText('單價先不要動').waitFor()
    await shot(member, 'mine')
    await member.locator('.find-button .count').waitFor({ state: 'detached' })
    // 手機上：卡片看得到在等什麼，新增的整筆送出。
    const phone = await world.open(browser, { phone: true }); phone.setDefaultTimeout(8000)
    await phone.locator('.sidebar').getByText('料號', { exact: true }).click()
    await phone.locator('.card').first().waitFor()
    await member.locator('.sidebar').getByText('料號', { exact: true }).click()
    await member.getByRole('button', { name: '＋ 新增一筆' }).click()
    await member.locator('.panel .record-field', { hasText: '料號' }).locator('input').fill('PN-5')
    await member.getByRole('button', { name: '送出，請負責人同意' }).click()
    await member.locator('.toast').getByText('已送出，等 me 同意才會生效').waitFor()
    await mei.click(mei.cell(2, version)); await mei.type('C-1'); await mei.press('Enter')
    await member.getByText('等同意：C-1').waitFor()
    await phone.evaluate(() => dispatchEvent(new Event('focus')))
    await phone.locator('.card').getByText('等同意：C-1').waitFor()
    await shot(phone, 'phone')
    await phone.locator('.card', { hasText: 'PN-3' }).click()
    await phone.getByRole('group', { name: '等同意的修改' }).getByRole('button', { name: '同意' }).waitFor()
    await shot(phone, 'phone-row')
    await phone.goto(`${phone.url().split('#')[0]}#${phone.url().split('#')[1]!.split('/')[0]}?todo=1`)
    await phone.getByRole('region', { name: '等你同意的' }).getByText('PN-5').first().waitFor()
    await shot(phone, 'phone-todo')
    await phone.locator('.asked').filter({ hasText: 'PN-5' }).getByRole('button', { name: '同意' }).click()
    await expect.poll(now).toContain('PN-5   ')
  } finally { await world.close() }
})

test('維護的人在首頁和表格選單看得到大概有多少人在用自己的資料', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { home: true })
  let phone: Page | undefined
  try {
    page.setDefaultTimeout(5000)
    const home = page.getByRole('region', { name: '首頁', exact: true })
    await home.getByRole('region', { name: '表格', exact: true }).waitFor()
    // 沒什麼人看時首頁不多一段。
    expect(await home.getByRole('region', { name: '大家在用你的資料' }).count()).toBe(0)
    await world.pool.query(`
      insert into tabloom.users (email, password_hash) select 'peer' || i || '@example.com', 'x' from generate_series(1, 24) i;
      insert into tabloom.members (database_id, user_id, access) select d.id, u.id, 'view' from tabloom.databases d, tabloom.users u where u.email like 'peer%';
      insert into tabloom.groups (name) values ('業務部'), ('資訊部');
      insert into tabloom.group_members select g.id, u.id from tabloom.groups g join tabloom.users u on u.email like 'peer%' and (u.id % 2 = 0) = (g.name = '業務部');
      insert into tabloom.prefs (database_id, user_id, key, value) select m.database_id, m.user_id, 'view:' || 'public."專案"'::regclass::oid, '{"view":null,"seen":[]}' from tabloom.members m where m.access = 'view'`)
    await page.reload()
    await home.getByRole('region', { name: '大家在用你的資料' }).getByRole('link', { name: /專案.*20 位以上，來自/ }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-readers.png` })
    await home.getByRole('button', { name: '看每一張表' }).click()
    await page.getByRole('dialog').getByRole('link', { name: /客戶.*看的人還不多/ }).click()
    await page.getByRole('heading', { name: '客戶' }).waitFor()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByRole('menuitem', { name: /大家在用你的資料/ }).or(page.getByRole('button', { name: /大家在用你的資料/ })).click()
    await page.getByRole('dialog').getByRole('link', { name: /專案/ }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-readers-dialog.png` })

    phone = await world.open(browser, { like: page, home: true, phone: true })
    await phone.getByRole('region', { name: '大家在用你的資料' }).scrollIntoViewIfNeeded()
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-readers-phone.png` })
  } finally {
    for (const p of [page, phone]) await p?.context().close()
    await world.close()
  }
})

test('有人在等的事首頁看得到；手機上同意申請、送出修改、留言都不會被擠出畫面', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const shot = async (p: Page, name: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
  try {
    await world.call('PUT', '/tables/客戶/gate', { fields: ['聯絡人'], add: false, del: false, only: null, people: [] })
    const member = await world.open(browser, { as: 'edit', phone: true }); member.setDefaultTimeout(6000)
    // 相關資料慢一點才讀到，會把下面的往下推；留言還是要在畫面裡。
    await member.route('**/backlinks', async (r) => { await new Promise((ok) => setTimeout(ok, 1000)); await r.continue() })
    // 按鈕全部要在畫面裡。
    const inside = async (p: Page, where: string) => {
      const cut = await p.locator(`${where} button:visible`).evaluateAll((all) => all.filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth }).map((b) => b.textContent))
      expect(cut).toEqual([])
    }
    await member.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await member.locator('.card').first().click()
    const panel = member.getByRole('complementary', { name: '單筆資料' })
    await panel.getByRole('button', { name: '留言', exact: true }).click()
    const talk = member.getByRole('region', { name: '留言' }), box = talk.getByLabel('寫留言')
    await panel.locator('.family-go').waitFor()
    await expect.poll(async () => (await box.boundingBox())!.y + 60 < (await panel.locator('footer').boundingBox())!.y, { timeout: 5000 }).toBe(true)
    await box.fill('請 @me 看一下')
    await talk.getByText('me 會收到提醒。').waitFor()
    await talk.getByRole('button', { name: '送出留言' }).click()
    await talk.getByRole('status').getByText('留言好了，me 會收到提醒。').waitFor()
    await shot(member, 'talk')
    await panel.locator('.record-field', { hasText: '聯絡人' }).locator('input').fill('示範聯絡人 Z')
    await panel.getByRole('button', { name: '送出，請負責人同意' }).waitFor()
    await inside(member, '.panel')
    await shot(member, 'panel')
    await panel.getByRole('button', { name: '送出，請負責人同意' }).click()
    await member.locator('.toast').getByText('同意才會生效', { exact: false }).waitFor()

    await world.pool.query(`with u as (insert into tabloom.users (email, password_hash) values ('audit@example.com', 'x') returning id)
      insert into tabloom.requests (database_id, user_id, access, note) select d.id, u.id, 'view', '年度稽核要核對客戶資料' from tabloom.databases d, u`)
    const owner = await world.open(browser, { phone: true, home: true }); owner.setDefaultTimeout(6000)
    const todo = owner.getByRole('region', { name: '要你做的' })
    await todo.getByText('有 1 件修改等你同意').waitFor()
    await shot(owner, 'home')
    await todo.getByRole('button', { name: /有 1 個人申請使用/ }).click()
    const dialog = owner.getByRole('dialog')
    await dialog.locator('.request summary').last().click()
    await dialog.getByLabel('可以用到哪一天').first().fill('2030-06-30')
    await dialog.locator('.request').getByRole('button', { name: '不設期限' }).waitFor()
    await inside(owner, 'dialog')
    await shot(owner, 'request')
    await dialog.locator('.request').getByRole('button', { name: '同意', exact: true }).click()
    const told = dialog.getByText('audit@example.com 現在可以看了', { exact: false })
    await told.waitFor()
    await expect.poll(() => told.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.left + 20, r.top + r.height / 2)?.closest('.notice') === el.closest('.notice') })).toBe(true)
    await shot(owner, 'told')
    await dialog.getByRole('button', { name: '關閉' }).last().click()
    await todo.getByRole('button', { name: /有 1 件修改等你同意/ }).click()
    const list = owner.getByRole('region', { name: '等你同意的' })
    await list.getByRole('button', { name: '同意', exact: true }).click()
    await list.getByText('都處理完了').waitFor()
    await shot(owner, 'done')
  } finally { await world.close() }
})

test('勾選的格子按 Enter 往下走，按空白鍵才勾選，一路按下去不會勾到不該勾的；看著一筆加欄位，加好回到同一筆', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '工具', fields: [{ name: '品名', kind: 'text' }, { name: '已歸還', kind: 'checkbox' }] })
    for (const 品名 of ['電鑽', '砂輪機', '雷射測距儀']) await world.call('POST', '/tables/工具/rows', { values: { 品名 } })
    const page = await world.open(browser), me = new Person(page)
    await page.locator('.sidebar').getByText('工具', { exact: true }).click()
    await me.click(me.cell(0, 0)); await me.press('ArrowRight')
    await me.press('Enter'); await me.press('Space')
    await expect.poll(async () => (await world.pool.query('select "已歸還" from public."工具" order by id')).rows.map((r) => r['已歸還'])).toEqual([null, true, null])
    // 看著一筆時加欄位，加好回到同一筆，直接填。
    await page.getByLabel('打開「砂輪機」').click()
    await page.locator('.panel').getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.getByRole('dialog').getByLabel('名稱', { exact: true }).fill('保管人')
    await page.getByRole('dialog').getByRole('button', { name: '新增', exact: true }).click()
    await page.locator('.panel h2').getByText('砂輪機').waitFor()
    await page.locator('.panel .record-field', { hasText: '保管人' }).locator('input').fill('小安')
    await page.locator('.panel').getByRole('button', { name: '儲存' }).click()
    await expect.poll(async () => (await world.pool.query('select "保管人" from public."工具" order by id')).rows.map((r) => r['保管人'])).toEqual([null, '小安', null])
  } finally { await world.close() }
})

test('依前面的答案決定要不要問、要不要必填；藏起來的不會送出去', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '採購申請', fields: [{ name: '廠商報價單號', kind: 'text' }, { name: '用途', kind: 'select', options: ['辦公用品', '設備', '其他'] }, { name: '說明', kind: 'longtext' }, { name: '金額', kind: 'number' }, { name: '急件', kind: 'checkbox' }] })
  await world.call('POST', '/tables/採購申請/rows', { values: { 用途: '設備', 金額: '100' } })
  const page = await world.open(browser, { phone: true })
  const shot = async (p: typeof page, name: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /所有表格/ }).click().catch(() => {})
    await page.getByText('採購申請', { exact: true }).first().click()
    await page.getByRole('button', { name: '做成表單請同事填' }).click()
    await page.keyboard.type('我要採購')
    await page.getByRole('button', { name: '「說明」依答案決定' }).click()
    await page.getByLabel('什麼時候問「說明」？').selectOption({ label: '看「用途」的答案' })
    // 還沒選是哪個答案，存的時候說出是哪一題。
    await page.getByRole('button', { name: '建立表單' }).click()
    await page.getByText('「說明」還沒選「用途」是哪個答案時才問。').waitFor()
    await page.getByRole('group', { name: '「用途」是哪個答案才問' }).getByRole('button', { name: '其他' }).click()
    await page.getByLabel('問的時候，一定要填嗎？').selectOption({ label: '一定要填' })
    await shot(page, 'rule')
    await page.getByRole('button', { name: '「說明」依答案決定' }).click()
    await page.getByText('「用途」是「其他」才問').waitFor()
    await page.getByRole('button', { name: '「廠商報價單號」依答案決定' }).click()
    await page.getByLabel('一定要填嗎？').selectOption({ label: '看「金額」的答案' })
    await page.getByLabel('「金額」多少必填').fill('5,000')
    await page.getByText('「金額」會排到「廠商報價單號」前面').waitFor()
    // 會繞一圈的不能選。
    await page.getByRole('button', { name: '「廠商報價單號」依答案決定' }).click()
    await page.getByRole('button', { name: '「金額」依答案決定' }).click()
    expect(await page.getByLabel('什麼時候問「金額」？').locator('option').allInnerTexts()).not.toContain('看「廠商報價單號」的答案')
    await page.getByRole('button', { name: '「金額」依答案決定' }).click()
    await shot(page, 'rules')
    await page.getByRole('button', { name: '建立表單' }).click()
    await page.getByRole('button', { name: '請同事填寫' }).click()
    const url = await page.getByLabel('表單的連結').inputValue()
    await page.getByLabel(/每個有 tabloom 帳號的人/).check()
    await page.getByText(/是誰填的會記下來/).waitFor()
    const guest = await world.open(browser, { as: 'guest', phone: true })
    guest.setDefaultTimeout(5000)
    await guest.goto('about:blank'); await guest.goto(url)
    const labels = async () => (await guest.locator('.record-field > label').allInnerTexts()).map((t) => t.replace(/\s/g, ''))
    await guest.getByLabel(/^用途/).waitFor()
    expect(await labels()).toEqual(['金額', '廠商報價單號', '用途', '急件'])
    const pick = async (o: string) => { await guest.getByLabel(/^用途/).click(); await guest.locator('.choices').getByText(o, { exact: true }).click() }
    await pick('其他')
    await guest.getByLabel(/^說明/).fill('要買盆栽')
    await shot(guest, 'fill')
    await pick('設備')
    await guest.getByLabel(/^說明/).waitFor({ state: 'detached' })
    // 重新整理後，藏起來的沒有留下來。
    await guest.reload(); await guest.getByLabel(/^用途/).waitFor()
    await pick('其他')
    expect(await guest.getByLabel(/^說明/).inputValue()).toBe('')
    await guest.getByLabel(/^金額/).fill('6000')
    await guest.getByRole('button', { name: '送出' }).click()
    await guest.getByText('請填寫「廠商報價單號」').waitFor(); await guest.getByText('請填寫「說明」').waitFor()
    await shot(guest, 'must')
    await guest.getByLabel(/^說明/).fill('要買盆栽')
    await pick('設備')
    await guest.getByLabel(/^廠商報價單號/).fill('Q-1')
    await guest.getByRole('button', { name: '送出' }).click()
    await guest.getByText('已經收到你填的內容').waitFor()
    expect(await guest.getByText('要買盆栽').count()).toBe(0)
    expect((await world.pool.query('select "廠商報價單號" as no, "用途" as use, "說明" as why, "金額"::int as cost from "採購申請" where "金額" <> 100')).rows).toEqual([{ no: 'Q-1', use: '設備', why: null, cost: 6000 }])
    // 再打開設定，條件還在。
    await page.getByRole('button', { name: '關閉', exact: true }).click()
    await page.getByRole('button', { name: '修改表單' }).click()
    await page.getByText('「金額」到 5000 以上就必填').waitFor()
  } finally { await world.close() }
})

test('請大家確認：看不到這張表的同事先說出來；結束前先問，不會一按就清掉回覆', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '保管清冊', fields: [{ name: '名稱', kind: 'text' }, { name: '保管人 email', kind: 'text' }] })
  for (const [名稱, who] of [['投影機', 'reader@example.com'], ['相機', 'me@example.com']]) await world.call('POST', '/tables/保管清冊/rows', { values: { 名稱, '保管人 email': who } })
  const page = await world.open(browser)
  page.setDefaultTimeout(5000)
  const open = async () => { await page.getByRole('button', { name: '表格選項' }).click(); await page.locator('.menu').getByText('請每個人確認自己的資料').click() }
  try {
    await (await world.open(browser, { as: 'view' })).context().close()
    const { members } = await world.call('GET', '/members')
    await world.call('PUT', `/members/${members.find((m: { email: string }) => m.email === 'reader@example.com').userId}/limits/保管清冊`, { match: 'all', filters: [], hidden: true })
    await page.locator('.sidebar').getByText('保管清冊').click()
    await open()
    await page.getByText(/reader@example.com 看不到這張表/).waitFor()
    await page.getByRole('button', { name: '開始請大家確認' }).click()
    await page.locator('dialog').waitFor({ state: 'hidden' }).catch(() => {})
    await world.call('POST', '/tables/保管清冊/ask/answers', { row: '2', ok: false, note: '換人了' })
    // 回覆讀得慢時馬上按，也要先問。
    await page.route(/\/ask(\?|$|\/progress)/, async (route) => { if (route.request().method() === 'GET') await new Promise((done) => setTimeout(done, 1200)); await route.continue() })
    await page.reload()
    await open()
    await page.getByRole('button', { name: '結束這次確認' }).click()
    await page.getByText('還有 1 筆要修改的沒處理').waitFor()
    expect((await world.pool.query('select from tabloom.asks')).rowCount).toBe(1)
    await page.getByRole('button', { name: '結束並清掉回覆' }).click()
    await expect.poll(async () => (await world.pool.query('select from tabloom.asks')).rowCount).toBe(0)
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('新增畫面的選單標出用到與還差的欄位；「還沒還的」「該還了」一按就備好條件，已歸還的不算', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  await world.call('POST', '/tables', { name: '工具外借', fields: [{ name: '借用人', kind: 'text' }, { name: '借出日', kind: 'date' }, { name: '預計歸還', kind: 'date' }, { name: '歸還日', kind: 'date' }] })
  for (const [借用人, 預計歸還, 歸還日] of [['阿明', day(1)], ['小華', day(-2)], ['大文', day(60)], ['雅婷', day(-9), day(-9)]]) await world.call('POST', '/tables/工具外借/rows', { values: { 借用人, 借出日: day(-20), 預計歸還, ...(歸還日 && { 歸還日 }) } })
  const page = await world.open(browser)
  const menu = page.locator('.layouts'), item = (name: string) => menu.getByRole('button', { name: new RegExp(`^${name}`) })
  const open = async () => { await page.locator('.sidebar').getByText('工具外借', { exact: true }).click(); await page.locator('[data-guide=views]').click() }
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-fits-${n}.png` }) }
  try {
    page.setDefaultTimeout(5000)
    await open()
    await shot('menu')
    expect(await item('時間軸').locator('.need').allTextContents()).toEqual(['日借出日', '日預計歸還'])
    expect(await item('看板').locator('.need[data-missing]').count()).toBe(1)
    // 存起來的篩選：名稱與條件都備好了。
    await item('還沒還的').click()
    expect(await page.getByLabel('名稱').inputValue()).toBe('還沒還的')
    await page.getByRole('button', { name: '儲存' }).click()
    await page.getByText('共 3 筆').waitFor()
    // 提醒：已經歸還的不算。
    await open()
    await item('該還了').click()
    await page.getByText('填了「歸還日」的不用提醒').waitFor()
    await page.getByText('現在有 2 筆要處理').waitFor()
    await shot('remind')
    await page.getByRole('button', { name: '開始提醒' }).click()
    await page.locator('[data-guide=todo] .count').getByText('2').waitFor()
    // 已經有的，按了就打開，不會再做一個。
    await open()
    await item('還沒還的').getByText('已經有「還沒還的」').waitFor()
    await shot('again')
    await item('還沒還的').click()
    await page.getByText('共 3 筆').waitFor()
    expect(await page.locator('dialog').count()).toBe(0)
    // 還差的欄位，建立時一起加上。
    await open()
    await item('看板').click()
    await page.getByRole('button', { name: '建立看板' }).click()
    await page.getByText('待處理').first().waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('欄位的選單不必捲就看得到全部，存好後看得出哪一欄受保護；依兩欄分組能直接排成對照表', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await EDITING.find((t) => t.id === '手機做對照表：每個部門每個月')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('部門費用', { exact: true }).click()
    await page.locator('.grid thead').getByRole('button', { name: /^部門/ }).click()
    const menu = page.locator('.popover.at-pointer')
    await menu.getByText('刪除這一欄').waitFor()
    expect(await menu.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-head-menu.png` })
    await menu.getByText('依這一欄分組').click()
    await page.getByLabel('每一組裡再依哪個欄位分組').selectOption('月份')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-to-cross.png` })
    await page.getByRole('button', { name: /^排成對照表/ }).click()
    await page.locator('.preview .cross').getByText('資訊部').first().waitFor()
    await page.getByRole('button', { name: '建立圖表' }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    await page.locator('.cross thead').getByText('資訊部').waitFor()
    // 一列一個月，十二個月都在。
    await page.locator('.cross').getByText('2026/12').first().waitFor()
  } finally { await page.context().close(); await world.close() }
})

test('手機篩日期、一起改日期時畫面都放得下；貼上資料時要決定的那一列看得清楚', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await HARDER.find((t) => t.id === '難題：手機點檢')!.before!(world.call, world.pool)
  try {
    const phone = await world.open(browser, { phone: true }), page = await world.open(browser)
    for (const p of [phone, page]) p.setDefaultTimeout(5000)
    await phone.getByText('滅火器', { exact: true }).first().click()
    await phone.getByRole('button', { name: '篩選', exact: true }).click()
    await phone.getByRole('button', { name: /上次點檢/ }).last().click()
    await phone.getByRole('button', { name: '這個月還沒有的' }).waitFor()
    // 太寬會由 world 記下來，關掉時一起說。
    await phone.waitForTimeout(400)
    await phone.reload(); await phone.getByRole('button', { name: '選取' }).click(); await phone.getByLabel(/全選/).click()
    await phone.getByRole('button', { name: '一起修改', exact: true }).click()
    await phone.getByRole('dialog').getByRole('button', { name: /上次點檢/ }).click()
    expect((await phone.getByRole('dialog').locator('.date-input').boundingBox())!.height).toBeLessThan(60)

    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.locator('.grid [data-cell="0-0"]').waitFor()
    await page.getByLabel('表格選項').click(); await page.getByText('匯入、核對名單').first().click()
    await page.locator('textarea').first().fill(TASKS.find((t) => t.id === '更新名單')!.clipboard!)
    const asking = page.locator('.paste-table .asking')
    await asking.getByRole('button', { name: '同一筆，更新它' }).waitFor()
    // 曾經和側欄的人數同名，縮成一小塊、白字疊在淺色上。
    expect(await asking.evaluate((e) => [getComputedStyle(e).display, getComputedStyle(e).color === getComputedStyle(document.body).color])).toEqual(['table-row', true])
    await page.getByRole('button', { name: '新增「備註」欄位，再看一次' }).waitFor()
  } finally { await world.close() }
})

test('行事曆的長條放在自己蓋住的那幾天上也會移；選項清單裡看得到怎麼新增', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await TASKS.find((t) => t.id === '畫行事曆')!.before!(world.call, world.pool)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('裝修工程', { exact: true }).click()
    // 挑選時不用猜：最後一項就是新增。
    await page.locator('.grid tbody tr').filter({ hasText: '驗收' }).getByText('林小姐').dblclick()
    await page.getByText('＋ 新增別的選項…').click(); await typeText(page, '吳先生'); await page.keyboard.press('Enter')
    await page.locator('.grid tbody tr').filter({ hasText: '驗收' }).getByText('吳先生').waitFor()
    await page.getByRole('button', { name: '＋ 圖表、日曆…' }).click()
    await page.locator('.layouts').getByText('日曆', { exact: true }).click()
    await page.getByRole('button', { name: '建立日曆' }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '下個月' }).click()
    // 1/11 到 1/13 的搬遷，從 11 日拖到 13 日：名稱寫過了 12、13 日，以前會被當成放回原處。
    const at = async (day: string) => { const r = (await page.locator(`[data-day="${day}"]`).first().boundingBox())!; return r.x + r.width / 2 }
    const bar = (await page.locator('[data-day="2027-01-11"] .span', { hasText: '搬遷' }).boundingBox())!, y = bar.y + 8
    const x = await at('2027-01-11'), to = await at('2027-01-13')
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move((x + to) / 2, y, { steps: 5 }); await page.mouse.move(to, y, { steps: 5 }); await page.mouse.up()
    await page.getByText('已把「搬遷」改到 2027/01/13 到 2027/01/15').waitFor()
  } finally { await page.context().close(); await world.close() }
})

test('手機上畫面的名稱很長時，表名看得完，也不會疊到「更多」', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables/客戶/views', { kind: 'grid', name: '剩不到三千元的（撥補參考用）', config: emptyConfig() })
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(5000)
    await page.getByText('客戶', { exact: true }).first().click()
    await view(page, '剩不到三千元的（撥補參考用）')
    const title = page.locator('.table-head .title h1'), tabs = page.locator('.table-head .tabs .more-tabs > button'), more = page.getByLabel('表格選項')
    await tabs.getByText('剩不到').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-long-view.png` })
    const [a, b] = [(await tabs.boundingBox())!, (await more.boundingBox())!]
    // 和表名同一排，放不下時縮短的是畫面的名稱。
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1)
    expect(await title.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  } finally { await page.context().close(); await world.close() }
})

test('左邊的「⋯」就能改名、刪除表格；再按一次畫面標籤能改名、刪除，刪錯了放得回來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const { id } = await world.call('POST', '/tables/客戶/views', { kind: 'grid', name: '重要客戶', config: emptyConfig() })
  await world.call('POST', '/tables', { name: '用完就丟', fields: [{ name: '名稱', kind: 'text' }] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const side = page.locator('.sidebar'), menu = page.locator('.side-list .menu'), tabs = page.locator('.tabs'), box = page.locator('dialog')
    await side.getByRole('button', { name: '「客戶」的選項' }).click()
    await menu.getByText('改名', { exact: true }).click()
    await box.getByRole('textbox').fill('往來客戶'); await page.keyboard.press('Enter')
    // 正在看的表改名後，留在原地。
    await page.getByRole('heading', { name: '往來客戶' }).waitFor()
    await side.getByRole('button', { name: '「用完就丟」的選項' }).click()
    await menu.getByText('刪除表格', { exact: true }).click()
    await box.getByRole('button', { name: '刪除表格' }).click()
    await side.getByText('用完就丟', { exact: true }).waitFor({ state: 'detached' })
    // 刪錯了，從左邊救回來；打開的就是救回來的那張。
    const gone = side.getByRole('button', { name: /^最近刪除的表格/ })
    await gone.click(); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gone.png` })
    await box.getByRole('button', { name: '救回「用完就丟」' }).click()
    await page.getByRole('heading', { name: '用完就丟' }).waitFor()
    await gone.waitFor({ state: 'detached' })
    await side.getByRole('button', { name: '「用完就丟」的選項' }).click()
    await menu.getByText('刪除表格', { exact: true }).click()
    await box.getByRole('button', { name: '刪除表格' }).click()
    // 剛刪掉的，下面那句話按一下就救回來。
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-dropped.png` })
    await page.locator('.toast', { hasText: '已刪除「用完就丟」' }).getByRole('button', { name: '復原' }).click()
    await page.getByRole('heading', { name: '用完就丟' }).waitFor()
    await gone.waitFor({ state: 'detached' })
    await side.getByRole('button', { name: '「用完就丟」的選項' }).click()
    await menu.getByText('刪除表格', { exact: true }).click()
    await box.getByRole('button', { name: '刪除表格' }).click()
    await gone.waitFor()
    await side.getByText('往來客戶', { exact: true }).click()
    await page.getByRole('heading', { name: '往來客戶' }).waitFor()

    await view(page, '重要客戶')
    const tab = tabs.getByRole('button', { name: /重要客戶/ })
    await tab.locator('.tab-more').waitFor(); await tab.click()
    await tabs.locator('.popover').getByText('改名', { exact: true }).click()
    await box.getByRole('textbox').fill('大客戶'); await page.keyboard.press('Enter')
    await tabs.getByText('大客戶', { exact: true }).click()
    await tabs.locator('.popover').getByText('刪除', { exact: true }).click()
    await box.getByRole('button', { name: '刪除這個畫面' }).click()
    await tabs.getByText('大客戶', { exact: true }).waitFor({ state: 'detached' })
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await tabs.getByText('大客戶', { exact: true }).waitFor()
    expect((await world.pool.query('select id::text from tabloom.views where name = $1', ['大客戶'])).rows).toEqual([{ id }])
  } finally { await page.context().close(); await world.close() }
})

test('留言寫錯了改得掉；不能重複的規則、給程式的帳號改得了，不必刪掉重來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/accounts', { name: '報表程式', access: 'view' })
  await world.call('POST', '/tables/客戶/rules', { kind: 'unique', fields: ['名稱'] })
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
    await page.locator('.grid').getByRole('button', { name: /打開/ }).first().click()
    const panel = page.getByRole('region', { name: '留言' })
    if (!await panel.count()) await page.getByRole('button', { name: '留言', exact: true }).click()
    await panel.getByLabel('寫留言').fill('明天打給他'); await panel.getByRole('button', { name: '送出留言' }).click()
    await panel.getByRole('button', { name: /^修改留言/ }).click()
    await panel.getByRole('textbox', { name: '修改留言' }).fill('後天打給他'); await shot('comment')
    await panel.getByRole('button', { name: '儲存' }).click()
    await panel.getByText('後天打給他').waitFor(); await panel.getByText('改過').waitFor()
    await page.keyboard.press('Escape'); await page.reload(); await page.locator('.grid').waitFor()

    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText(/避免重複或撞期/).first().click(); await page.locator('dialog').waitFor(); await shot('rules')
    await page.locator('dialog').getByRole('button', { name: /^修改/ }).click()
    await page.locator('dialog').getByLabel('聯絡人', { exact: true }).check(); await shot('rule')
    await page.locator('dialog').getByRole('button', { name: '儲存' }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    expect((await world.call('GET', '/tables')).tables.find((t: { name: string }) => t.name === '客戶').rules).toMatchObject([{ kind: 'unique', fields: ['名稱', '聯絡人'] }])

    await page.getByText('邀請同事、設定權限').click(); await page.getByText('給其他程式或 AI 使用').click()
    await page.locator('dialog .people').getByText('報表程式').waitFor(); await shot('accounts')
    await page.getByRole('button', { name: /^更改「報表程式」/ }).click(); await shot('account')
    await page.getByLabel('給誰用').fill('月報程式'); await page.getByLabel('可以做什麼').selectOption('edit')
    await page.locator('dialog').getByRole('button', { name: '儲存' }).click()
    await page.locator('dialog .people').getByText('月報程式').waitFor()
    expect((await world.pool.query('select name, access from tabloom.accounts')).rows).toEqual([{ name: '月報程式', access: 'edit' }])
  } finally { await page.context().close(); await world.close() }
})

test('選一格直接貼上連標題一起複製的：標題不會蓋掉那一筆，名稱不一樣時先給看怎麼對', { timeout: 40_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    const first = page.locator('.grid [data-cell="0-0"]')
    const names = async () => (await world.pool.query(`select string_agg("名稱", '、' order by id) as n from public."客戶"`)).rows[0].n
    const was = await names()
    const paste = async (text: string) => { await page.evaluate((t) => navigator.clipboard.writeText(t), text); await first.click(); await page.keyboard.press('Control+v') }
    // 別的系統匯出來的，標題的說法不同。
    await paste('客戶名稱\t行業\t窗口\n日日選物\t零售\t鄭小姐\n北風物流\t物流\t周小姐')
    await page.getByRole('heading', { name: '貼上資料' }).waitFor()
    await page.getByLabel('第一列是欄位名稱').waitFor()
    expect(await page.getByLabel('第一列是欄位名稱').isChecked()).toBe(true)
    await page.getByRole('button', { name: '取消', exact: true }).click()
    expect(await names()).toBe(was)
    // 只複製一欄，標題和這一欄同名。
    await paste('名稱\n山海精機一廠')
    await first.getByText('山海精機一廠').waitFor()
    expect(await names()).toBe(was.replace('山海精機', '山海精機一廠'))
    // 沒有標題的照樣直接貼。
    await paste('東籬\t製造\n西窗\t零售')
    await first.getByText('東籬').waitFor()
    expect(await names()).toMatch(/^東籬、西窗、/)
  } finally { await page.context().close(); await world.close() }
})

test('告示：同事開著的表馬上看到，報告、問問看與印出來都有，手機放得下，拿掉就不見', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { today: true })
  try {
    page.setDefaultTimeout(5000)
    const sign = page.getByRole('status', { name: '「客戶」的告示' })
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.locator('.grid').waitFor()
    // 別人貼的：這一頁沒有重新整理也會出現。
    const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short' }).format(d) }
    const clock = { today: day(0), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    await world.call('PUT', '/tables/客戶/sign', { text: '這裡不再更新，請改看另一張表', until: day(3), instead: '專案', clock })
    await sign.waitFor()
    // 印出來仍然在，按鈕不印。
    await page.emulateMedia({ media: 'print' })
    expect([await sign.isVisible(), await sign.getByRole('button').first().isVisible()]).toEqual([true, false])
    await page.emulateMedia({ media: 'screen' })
    if (process.env.SHOT) { await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOT}-sign-phone.png` }); await page.setViewportSize({ width: 1200, height: 760 }) }
    await sign.getByRole('button', { name: '打開「專案」' }).click()
    await page.getByRole('heading', { name: '專案', level: 1 }).waitFor()
    // 專案的報告放了客戶的數字，所以也要說。
    const { id } = await world.call('POST', '/tables/專案/views', { kind: 'overview', name: '月報', config: { ...emptyConfig(), tiles: [{ table: '客戶' }] } })
    await page.goto(page.url().replace(/#.*/, (h) => `${h.split('/')[0]}/${encodeURIComponent('專案')}/${id}`)); await page.reload()
    await sign.getByText('「客戶」：這裡不再更新').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sign-report.png` })
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await sign.getByRole('button', { name: '修改或拿掉' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sign-edit.png` })
    await page.getByRole('button', { name: '現在就拿掉' }).click()
    await sign.waitFor({ state: 'detached' })
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('刪除欄位前先看到誰在用，先通知同事；同事在提醒裡看得到，改名時也會說', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const plain = { match: 'all', filters: [], sorts: [], hidden: [] }
  const about = (await world.call('GET', '/tables')).tables.find((t: { name: string }) => t.name === '客戶').fields.map((f: { name: string }) => f.name) as string[]
  expect(about).toContain('產業')
  await world.call('POST', '/tables/客戶/views', { name: '零售業', config: { ...plain, filters: [{ field: '產業', op: 'is', value: '零售' }] } })
  await world.call('POST', '/tables/客戶/views', { name: '各產業', kind: 'chart', config: { ...plain, by: '產業', chart: { shape: 'bar' } } })
  await world.call('POST', '/keys', { name: '總機查詢', tables: ['客戶'] })
  const mate = await world.open(browser, { as: 'edit' })
  await mate.locator('.sidebar').getByText('客戶', { exact: true }).click(); await mate.locator('.grid').waitFor()
  await expect.poll(async () => (await world.pool.query(`select count(*)::int as n from tabloom.prefs where key like 'view:%'`)).rows[0].n).toBeGreaterThan(0)
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const shot = async (n: string, p = page) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    const menu = async (name: string, item: string) => { await page.locator('.grid').getByRole('button', { name: new RegExp(`^${name}`) }).first().click(); await page.getByRole('menuitem', { name: item }).or(page.getByRole('button', { name: item })).first().click() }
    await menu('產業', '刪除這一欄')
    const box = page.locator('dialog'), used = box.getByRole('group', { name: '誰在用這一欄' })
    await used.getByText('零售業').waitFor(); await used.getByText('各產業').waitFor(); await used.getByText('總機查詢').waitFor(); await shot('used')
    await box.getByRole('button', { name: '先通知他們' }).click()
    await box.getByLabel(/哪一天改/).fill('2027-01-09'); await box.getByLabel(/想說的話/).fill('以後看「規模」'); await shot('tell')
    await box.getByRole('button', { name: /^通知最近看過的同事/ }).click()
    // 視窗關掉並說已通知；再打開也看得到。
    await page.getByText('已通知用到「產業」的同事，這一欄還在').waitFor(); await box.waitFor({ state: 'detached' })
    await menu('產業', '刪除這一欄'); await box.getByText(/已通知同事/).waitFor(); await shot('told')
    await box.getByRole('button', { name: '取消' }).click()
    // 不用先按刪除，也能直接寫通知。
    await menu('產業', '通知同事這一欄要拿掉'); await box.getByLabel(/哪一天改/).waitFor(); await box.getByRole('button', { name: '返回' }).click(); await box.waitFor({ state: 'detached' })
    expect((await world.call('GET', '/tables')).tables.find((t: { name: string }) => t.name === '客戶').fields.map((f: { name: string }) => f.name)).toContain('產業')

    await mate.reload()
    await mate.locator('[data-guide=todo]').click()
    const told = mate.locator('.todo-line').filter({ hasText: '「客戶」的「產業」1/9 要刪除：以後看「規模」' })
    await told.waitFor(); await shot('mate', mate)
    await told.getByRole('button').click(); await told.waitFor({ state: 'detached' })

    await menu('產業', '名稱、類型')
    await box.getByLabel('名稱').first().fill('行業別')
    await box.getByRole('region', { name: '會影響誰' }).getByText('總機查詢').waitFor(); await shot('rename')
  } finally { await mate.context().close(); await page.context().close(); await world.close() }
})

test('別人貼告示時，訂閱這張表的人在提醒看得到，點開寫著告示', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { today: true })
  try {
    page.setDefaultTimeout(5000)
    await world.call('PUT', '/watches', { table: '客戶', row: null, timeZone: 'Asia/Taipei' })
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
    await world.call('PUT', '/tables/客戶/sign', { text: '盤點中，數量先別引用', until, clock: { today: until, timeZone: 'Asia/Taipei' } })
    // 當成同事在一分鐘前貼的；自己貼的不會通知自己。
    await world.pool.query(`update tabloom.signs set user_id = null, at = now() - interval '1 minute'; update tabloom.watches set seen_at = now() - interval '2 minutes'`)
    await page.reload()
    await page.locator('[data-guide=todo]').click(); await page.locator('.todo-line').filter({ hasText: '「客戶」貼了告示：盤點中' }).getByRole('button', { name: '看改了什麼' }).click()
    await page.getByRole('dialog').getByText('盤點中，數量先別引用').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sign-watch.png` })
    await page.getByRole('button', { name: '打開這張表' }).click()
    await page.getByRole('status', { name: '「客戶」的告示' }).waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})
