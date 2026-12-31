import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'
import { Sorting } from '../server/platform/sorting.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld() }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

for (const phone of [false, true]) {
  test(`${phone ? '手機' : '電腦'}：打開 AI 整理，看待辦的原文、拿出合錯的，按做與不做，改好後一次回覆`, { timeout: 90_000 }, async () => {
    const page = await world.open(browser, { phone, home: true }); page.setDefaultTimeout(8000)
    const look = (name: string) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/${phone ? '手機' : '電腦'}-${name}.png` })
    const { rows } = await world.pool.query<{ id: string }>(`delete from tabloom.feedback_sorter; delete from tabloom.feedback; delete from tabloom.feedback_todos`).then(() => world.pool.query<{ id: string }>(
      `insert into tabloom.feedback (text, screen) select unnest($1::text[]), 'grid' returning id::text`, [['手機上找不到匯出', '下載 Excel 在哪裡？', '匯出的按鈕不見了', '日曆標題被切掉', '每一筆都要跳出確認', '想要每週寄摘要給主管']]))
    const ids = rows.map((r) => r.id), states = async () => (await world.pool.query<{ state: string }>('select state from tabloom.feedback order by id')).rows.map((r) => r.state)
    await page.reload(); await page.getByText('有 6 則意見還沒回覆').click()
    await page.getByRole('button', { name: '讓 AI 整理' }).click(); await look('1-打開')
    await page.getByRole('button', { name: '讓我的 AI 整理' }).click(); await page.getByLabel('要對 AI 說的話').waitFor(); await look('2-每週')
    await page.getByRole('button', { name: '回到意見' }).click(); await page.getByText('還有 6 則沒整理').waitFor()
    // 這一步是管理員的 AI 送回來的。
    await new Sorting(world.pool, false).run({ todos: [
      { title: '手機上找得到匯出', kind: 'polish', why: '現在做不到，最多人遇到', reply: '手機的「更多」會加上匯出。', ids: ids.slice(0, 4) },
      { title: '每一筆都先確認', kind: 'change', why: '多數人會多一個步驟', reply: '每筆都確認會讓大家變慢，可以改用「修改要先經過同意」。', advice: 'skip', ids: [ids[4]!] }] })
    await page.reload(); await page.getByText('有 2 張意見的待辦等你決定').click()
    const card = page.locator('.fb-cards > li').first(); await card.waitFor(); await look('3-待辦')
    await card.getByRole('button', { name: '看原文' }).click(); await look('4-原文')
    await card.locator('.feedback-list li').filter({ hasText: '日曆標題' }).getByRole('button', { name: '不是同一件事' }).click()
    await page.getByText('還有 2 則沒整理').waitFor(); await card.getByText('3 則・').waitFor()
    await card.getByRole('button', { name: '收起原文' }).click()
    await page.getByRole('button', { name: '做：手機上找得到匯出', exact: true }).click(); await look('5-做')
    await page.getByRole('button', { name: '放進「會改」，回覆 3 則' }).click(); await page.getByText('已回覆 3 則').waitFor()
    await page.getByRole('button', { name: '不做：每一筆都先確認' }).click(); await page.getByRole('button', { name: '不做，回覆 1 則' }).click(); await page.getByText('已回覆 1 則').waitFor()
    expect(await states()).toEqual(['planned', 'planned', 'planned', 'new', 'declined', 'new'])
    await page.getByRole('button', { name: /^會改 3/ }).click(); await page.getByRole('button', { name: /手機上找得到匯出/ }).click(); await look('6-會改')
    await page.getByRole('button', { name: '回覆「改好了」' }).click(); await page.getByText('已回覆 3 則').waitFor()
    expect((await world.pool.query('select state from tabloom.feedback_todos order by id')).rows).toEqual([{ state: 'done' }, { state: 'declined' }])
    await page.close()
  })
}
