import { mkdirSync, writeFileSync } from 'node:fs'
import { glance, type Glance } from './glance.ts'
import { fill, walk } from './looks.ts'
import { launch, newWorld } from './world.ts'

/** node ux/glance-run.ts 資料夾 [電腦|手機|關係圖]，三個用不同的 UX_DATABASE_URL 可以同時跑：走過每個畫面，存截圖和「懶得讀」量到的問題。 */
const [dir = '/tmp/glance', only] = process.argv.slice(2)
mkdirSync(dir, { recursive: true })
const found: Record<string, Glance> = {}, browser = await launch()

/** 好幾組連在一起的表：一對多、多對多、自己連自己，加上兩張沒有連的。 */
async function linked(call: Awaited<ReturnType<typeof newWorld>>['call']) {
  const link = (name: string, linkTable: string) => ({ name, kind: 'link', linkTable })
  const table = (name: string, ...more: object[]) => call('POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }, ...more] })
  await table('往來公司'); await table('名片', link('公司', '往來公司')); await table('往來紀錄', link('對象', '名片'))
  await table('設備清單'); await table('設備借用', link('設備', '設備清單'))
  await table('範例-專案清單'); await table('範例-專案工作', link('專案', '範例-專案清單'))
  await table('範例-料號清單'); await table('範例-釋出紀錄'); await call('POST', '/tables/範例-釋出紀錄/fields', { name: '適用料號', kind: 'links', linkTable: '範例-料號清單' })
  for (const [name, kind] of [['屬於哪個大項', 'link'], ['要等哪幾件', 'links']]) await call('POST', '/tables/範例-專案工作/fields', { name, kind, linkTable: '範例-專案工作' })
  await table('作業代號'); await table('場地排程')
}

try {
  for (const [device, phone] of [['電腦', false], ['手機', true]] as const) if (!only || only === device) {
    const world = await newWorld()
    try {
      await fill(world)
      await walk(world, browser, phone, async (name, _, page) => {
        if (name.endsWith('（列印）')) return
        found[`${device} ${name}`] = await glance(page)
        await page.screenshot({ path: `${dir}/${device} ${name}.png`, animations: 'disabled', caret: 'hide' })
      })
    } finally { await world.close() }
  }
  if (!only || only === '關係圖') {
  const world = await newWorld()
  try {
    await linked(world.call)
    for (const [device, phone] of [['電腦', false], ['手機', true]] as const) {
      const page = await world.open(browser, { phone }); page.setDefaultTimeout(8000)
      if (!phone) await page.setViewportSize({ width: 1600, height: 900 })
      if (phone) {
        await page.getByRole('button', { name: '關閉清單' }).click()
        await page.getByRole('button', { name: '怎麼用', exact: true }).filter({ visible: true }).first().click()
        await page.getByText('看表格怎麼連在一起').first().click(); await page.getByRole('button', { name: '打開關係圖' }).click()
        const shut = page.getByRole('button', { name: /關閉說明|關閉怎麼用/ }); if (await shut.count()) await shut.first().click()
      } else { await page.locator('.sidebar').getByText('專案', { exact: true }).click(); await page.getByRole('button', { name: '看關係圖' }).first().click() }
      if (await page.getByRole('button', { name: '看全部', exact: true }).count()) await page.getByRole('button', { name: '看全部', exact: true }).click()
      await page.locator('.table-box').first().waitFor(); await page.waitForTimeout(500)
      const name = `${device} 關係圖`
      found[name] = await glance(page)
      await page.screenshot({ path: `${dir}/${name}.png` })
    }
  } finally { await world.close() }
  }
} finally { await browser.close() }

writeFileSync(`${dir}/found${only ? `-${only}` : ''}.json`, JSON.stringify(found, null, 1))
for (const [name, f] of Object.entries(found)) console.log(`${Object.keys(f).length ? '✗' : '✓'} ${name}${Object.entries(f).map(([k, v]) => `\n    ${k}：${v.slice(0, 3).join('｜')}${v.length > 3 ? ` …共 ${v.length}` : ''}`).join('')}`)
