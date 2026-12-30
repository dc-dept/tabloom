/**
 * 表很多時還快不快：在一個資料庫裡放很多張小表，量常做的事各要多久。
 *   UX_DATABASE_URL=… node ux/many.ts 500 2000
 * 每一項量三次取中間的；電腦手機各量一次。標準在 docs/acceptance.md：每一個都在 1 秒內。
 */
import { chromium, type Page } from 'playwright-core'
import { launch, newWorld } from './world.ts'

const sizes = process.argv.slice(2).map(Number).filter(Boolean)
const TOPICS = ['設備', '採購', '出貨', '會議', '費用', '訪客', '維修', '訓練', '合約', '樣品'], PLACES = ['北區', '中區', '南區', '一廠', '二廠', '研發', '業務', '總務', '倉儲', '品保']
void chromium

const time = async (run: () => Promise<unknown>) => { const from = performance.now(); await run(); return performance.now() - from }

for (const size of sizes.length ? sizes : [500, 2000]) {
  const world = await newWorld({ demo: false })
  const browser = await launch()
  try {
    for (let from = 0; from < size; from += 100) {
      const some = Array.from({ length: Math.min(100, size - from) }, (_, i) => from + i)
      await world.pool.query(some.map((i) => {
        const name = `${PLACES[i % 10]}${TOPICS[Math.floor(i / 10) % 10]}紀錄 ${String(i + 1).padStart(4, '0')}`
        return `create table public."${name}" (id bigint generated always as identity primary key, 名稱 text, 負責人 text, 日期 date, 狀態 text, 金額 numeric);
          insert into public."${name}" (名稱, 負責人, 日期, 狀態, 金額) select '項目 ' || g, '王小明', date '2026-12-01' + g, '進行中', g * 100 from generate_series(1, 20) g`
      }).join(';'))
    }
    await world.pool.query('analyze')
    const last = `${PLACES[(size - 1) % 10]}${TOPICS[Math.floor((size - 1) / 10) % 10]}紀錄 ${String(size).padStart(4, '0')}`
    const api: Record<string, number> = {}
    for (const phone of [false, true]) {
      const page: Page = await world.open(browser, { phone, home: true })
      const slow: Record<string, number> = {}
      page.on('requestfinished', (r) => { const t = r.timing(), path = decodeURIComponent(new URL(r.url()).pathname); if (path.startsWith('/api') && t.responseEnd > (slow[path] ?? 0)) slow[path] = Math.round(t.responseEnd) })
      const home = () => page.goto(world.origin + '/').then(() => page.locator('.home').waitFor())
      const open = async () => {
        if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
        await page.locator('.side-tables li button').first().waitFor()
      }
      const steps: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
        ['打開首頁', async () => {}, home],
        ['左側清單', home, open],
        ['找所有表格', home, async () => { await page.keyboard.press('Control+k'); await page.locator('.find input').first().fill(last); await page.locator('.find-body').getByText(last).first().waitFor({ timeout: 15_000 }) }],
        ['打開一張表', async () => { await home(); await open() }, async () => { await page.locator('.side-tables li button').first().click(); await page.locator('.grid, .cards').first().waitFor() }],
      ]
      for (const [name, before, run] of steps) {
        const took: number[] = []
        for (let i = 0; i < 3; i++) { await before(); try { took.push(await time(run)) } catch (e) { console.log(`   ${name} 做不到：${(e as Error).message.split('\n')[0]}`); break } }
        console.log(`${size} 張 ${phone ? '手機' : '電腦'} ${name}：${Math.round(took.toSorted((a, b) => a - b)[Math.floor(took.length / 2)] ?? NaN)} 毫秒`)
      }
      Object.entries(slow).toSorted((a, b) => b[1] - a[1]).slice(0, 6).forEach(([p, ms]) => console.log(`     ${ms} ms ${p}`))
      if (!phone) { console.log('  DOM', await page.locator('*').count()); await page.screenshot({ path: `/tmp/many-${size}.png` }) }
    }
    api['建表提醒'] = await time(() => world.call('POST', '/similar', { name: '設備紀錄', fields: ['名稱', '負責人'] }).catch((e: Error) => console.log(e.message)))
    for (const [k, v] of Object.entries(api)) console.log(`${size} 張 ${k}：${Math.round(v)} 毫秒`)
  } finally { await browser.close(); await world.close() }
}
