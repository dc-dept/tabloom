import './part.ts'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Person } from './person.ts'
import { compare, judge, snapshot, type Snapshot } from './talk/judge.ts'
import { SCENES, type Step } from './talk/scenes.ts'
import { launch, newWorld } from './world.ts'

// 沒有 AI 也做得完：同一個情境（docs/talk.md）只用網頁做，用同一把尺比對資料庫與畫面上看得到的答案。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const pasted = (step: Step) => step.say.split('\n').slice(1).join('\n')

/** 一步一步做，做完馬上比對；回傳這一步用了幾下。 */
async function web(name: string) {
  const scene = SCENES.find((s) => s.name === name)!, world = await newWorld({ demo: false }), page = await world.open(browser), p = new Person(page)
  page.setDefaultTimeout(8000)
  await page.clock.setFixedTime('2027-01-04T10:00:00+08:00')
  let before: Snapshot = await snapshot(world.pool)
  const shot = (what: string) => (process.env.SHOT ? page.screenshot({ path: `${process.env.SHOT}/web-${name}-${what}.png` }) : undefined)
  /** 第 n 步（從 1 算）：做完後資料庫要正好是他要的。 */
  const make = async (n: number, run: (step: Step) => Promise<void>) => {
    const step = scene.steps[n - 1]!
    await run(step).catch(async (e: unknown) => { await shot('failed'); throw e })
    await shot(String(n))
    await expect.poll(async () => { const d = compare(before, await snapshot(world.pool), step, scene.steps.slice(0, n).map((s) => `${s.say}${s.answer ?? ''}`).join('\n')); return [...d.missing, ...d.wrong] }, { message: `第 ${n} 步` }).toEqual([])
    before = await snapshot(world.pool)
  }
  /** 第 n 步的答案要在畫面上看得到。 */
  const ask = async (n: number, run: () => Promise<string>) => {
    const seen = await run().catch(async (e: unknown) => { await shot('failed'); throw e })
    await shot(String(n))
    expect([n, judge(scene.steps[n - 1]!, seen), seen]).toEqual([n, 'right', seen])
  }
  const paste = (table: string) => async (step: Step) => {
    await page.evaluate((t) => navigator.clipboard.writeText(t), pasted(step))
    await p.click('＋ 新增表格'); await p.click('貼上資料'); await p.press('Control+v')
    await p.fill('新表的名稱', table); await page.waitForTimeout(800); await shot(table); await p.click(page.getByRole('button', { name: /放入 \d+ 筆/ }))
    await page.getByText(`已建立「${table}」`).waitFor()
  }
  const open = async (table: string) => { await p.click(page.locator('.sidebar').getByText(table, { exact: true })); await page.getByRole('heading', { name: table, exact: true }).waitFor() }
  const search = async (text: string) => { await p.fill('搜尋這張表', text); await page.waitForTimeout(700) }
  const column = async (field: string) => (await page.locator('thead th').allInnerTexts()).findIndex((t) => t.trim().startsWith(field))
  /** 找到那一筆，點那一格改掉。 */
  const change = async (who: string, field: string, value: string) => {
    await search(who)
    const cell = page.locator('tbody tr', { hasText: who }).first().locator('td, th').nth(await column(field))
    await p.click(cell); await p.type(value); await p.press('Enter')
  }
  /** 打字的欄位改成從另一張表挑。 */
  const connect = async (field: string, to: string) => {
    await p.click(page.locator('.grid thead').getByRole('button', { name: field, exact: true })); await p.click('改成從另一張表挑選')
    await p.choose('從哪張表挑選', to); await p.click(page.getByRole('button', { name: '改成用挑的', exact: true })); await page.locator('dialog').waitFor({ state: 'detached' })
  }
  const add = async (values: Record<string, string>) => {
    await p.click('＋ 新增一筆')
    const panel = page.locator('.panel')
    for (const [field, value] of Object.entries(values)) {
      const pill = panel.getByRole('button', { name: value, exact: true }), box = panel.getByLabel(new RegExp(`^${field}`)).first()
      if (await pill.count()) await p.click(pill.first())
      else { await p.click(box); await p.type(value); if (await box.getAttribute('role') === 'combobox') { await page.waitForTimeout(500); await p.press('Enter') } }
    }
    await p.click(panel.getByRole('button', { name: '新增', exact: true })); await panel.waitFor({ state: 'detached' })
  }
  const grid = async () => (await page.locator('tbody tr').allInnerTexts()).join('\n')
  return { world, page, p, make, ask, paste, open, search, change, connect, add, grid, close: async () => { await page.context().close(); await world.close() } }
}

test('客戶訂單：建表、貼上、修改、新增與每一題，只用網頁都做得完', { timeout: 120_000 }, async () => {
  const { page, p, make, ask, paste, open, search, change, grid, close } = await web('客戶訂單')
  try {
    await make(2, paste('客戶'))
    await make(3, paste('訂單'))
    const chip = (option: string) => p.click(page.getByRole('button', { name: new RegExp(`^${option}\\s*\\d*$`) }))
    await ask(4, async () => { await chip('未出貨'); await p.choose(page.getByLabel('「金額」的合計').first(), '加總'); await page.getByText('共 21 筆').waitFor(); return page.locator('main').innerText() })
    await open('客戶')
    await make(5, () => change('宏宇電子', '電話', '02-5550-2299'))
    await open('訂單')
    await make(6, (step) => change(step.edits![0]![0], '狀態', '已出貨'))
    await make(7, async (step) => { for (const [who] of step.edits!) await change(who, '狀態', '已出貨') })
    await search('')
    await ask(8, async () => {
      await chip('未出貨'); await p.click(page.getByRole('button', { name: /^篩選/ }).first()); await p.click('＋ 再加一個條件')
      await p.click(page.locator('.field-choices').getByText('預計交期'));
      await p.choose(page.locator('select[aria-label="條件"]').last(), '到這天為止'); await p.type('2027/1/12'); await p.press('Enter'); await page.waitForTimeout(800)
      return grid()
    })
    await p.click('回到原本的畫面')
    await ask(10, async () => { await search('SO-024'); return grid() })
    await ask(11, async () => { await search('SO-021'); return grid() })
    await search('')
    await ask(9, async () => {
      await p.click('在「客戶」看每一筆的合計金額')
      await p.click('打開「客戶」'); await p.click('排序'); await p.click(page.locator('.field-choices').getByText('訂單金額合計')); await page.waitForTimeout(800)
      return page.locator('tbody tr').first().innerText()
    })
    await open('訂單')
    await make(12, async () => {
      await p.click('＋ 新增一筆')
      const panel = page.locator('.panel')
      await p.fill(panel.getByLabel(/訂單編號/), 'SO-046'); await p.fill(panel.getByLabel(/品項/), '馬達'); await p.fill(panel.getByLabel(/數量/), '12'); await p.fill(panel.getByLabel(/金額/), '54000')
      await p.fill(panel.getByLabel(/下單日/), '2027-01-04'); await p.fill(panel.getByLabel(/預計交期/), '2027-01-25')
      await p.click(panel.getByLabel(/狀態/)); await p.click(page.getByText('未出貨', { exact: true }).last())
      await p.click(panel.getByLabel(/客戶/).first()); await p.type('日昇機電')
      await p.click(page.getByText(/^＋ 把「日昇機電」加到「客戶」/))
      // 新客戶還在存的時候，「新增」按不下去。
      await panel.getByText('新的「日昇機電」').waitFor()
      await p.click(panel.getByRole('button', { name: '新增', exact: true })); await panel.waitFor({ state: 'detached' })
      await open('客戶')
      for (const [field, value] of [['聯絡人', '周佳蓉'], ['電話', '02-5550-1113'], ['地區', '北區']] as const) await change('日昇機電', field, value)
      await search('')
    })
    const answer = async (question: string) => { await p.click('問問看'); await p.type(question); await p.press('Enter'); await page.waitForTimeout(1500); const seen = await page.locator('main, dialog[open]').last().innerText(); return seen }
    await ask(13, async () => {
      await open('客戶'); await p.click('篩選'); await p.click(page.locator('.field-choices').getByText('地區')); await page.waitForTimeout(500)
      await p.click(page.getByText('南區', { exact: true }).last()); await page.waitForTimeout(800)
      return `${await grid()}\n${await answer('地區是南區、狀態是未出貨的訂單有幾張')}`
    })
    await open('訂單')
    await ask(14, async () => { await search('晶遠科技'); return page.locator('main').innerText() })
  } finally { await close() }
})

test('零件管理：建表、貼上、修改、新增與每一題，只用網頁都做得完', { timeout: 120_000 }, async () => {
  const { page, p, make, ask, paste, open, search, change, connect, add, grid, close } = await web('零件管理')
  try {
    await make(2, paste('供應商'))
    await make(3, async (step) => { await paste('料件')(step); await connect('供應商', '供應商') })
    await make(4, async (step) => { await paste('料件結構')(step); await connect('上層', '料件'); await connect('下層', '料件') })
    await open('料件')
    await ask(5, async () => {
      await p.click('篩選'); await p.click(page.locator('.field-choices').getByText(/^\W*庫存$/).first())
      await p.choose(page.locator('select[aria-label="條件"]').last(), '小於'); await p.click('和另一欄比'); await page.waitForTimeout(800)
      return grid()
    })
    await open('料件結構')
    // 連結只顯示品名，要看料號就帶出來；做一次，以後都看得到。
    for (const link of ['上層', '下層']) {
      await p.click(page.locator('.grid thead').getByRole('button', { name: link, exact: true })); await p.click(`帶出「${link}」的其他內容`)
      await p.click(page.getByLabel('料號').last()); await p.click(page.locator('dialog').getByRole('button', { name: /^(新增|加上|儲存|帶出)/ }).last()); await page.locator('dialog').waitFor({ state: 'detached' })
    }
    await ask(6, async () => { await search('離心泵 1HP'); return grid() })
    await ask(7, async () => { await search('O 型環 30mm'); return grid() })
    await search('')
    await open('料件')
    await make(8, () => change('S-007', '庫存', '420'))
    await make(9, (step) => change('S-004', '庫存', step.edits![0]![1]))
    await make(10, () => change('S-009', '安全庫存', '90'))
    await search('')
    await make(11, async () => {
      await add({ 料號: 'S-031', 品名: '耐熱墊片', 類別: '零件', 單位: '個', 庫存: '200', 安全庫存: '50', 供應商: '群力橡膠' })
      await open('料件結構'); await add({ 上層: 'A-12', 下層: 'S-031', 用量: '2' })
    })
    await open('料件')
    await ask(12, async () => { await search('群力橡膠'); await p.choose(page.getByLabel('「庫存」的合計').first(), '加總'); await page.waitForTimeout(600); return page.locator('main').innerText() })
    await ask(13, async () => { await search('軸封組'); return grid() })
    await ask(14, async () => { await search('S-099'); return page.locator('main').innerText() })
  } finally { await close() }
})
