import { readFileSync } from 'node:fs'
import type { Page } from 'playwright-core'

/** 圈的是什麼。寫在紀錄和錯誤訊息裡，看得出走到哪裡。 */
const ringed = (p: Page) => p.evaluate(() => {
  const e = document.querySelector<HTMLElement>('[data-next]')
  if (!e) return null
  const r = e.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2, top = document.elementFromPoint(x, y)
  const label = (e as HTMLInputElement).labels?.[0]?.textContent ?? ''
  return { x, y, tag: e.tagName, type: (e as HTMLInputElement).type ?? '', name: ((/^(SELECT|INPUT|TEXTAREA)$/.test(e.tagName) ? e.getAttribute('aria-label') || label : e.textContent || e.getAttribute('aria-label')) ?? '').trim().slice(0, 24), sheet: !!e.closest('.drop'), covered: !top || !(e.contains(top) || top.contains(e)), by: top ? `${top.tagName}.${top.getAttribute('class')}` : '畫面外', practice: !!e.closest('.practice') }
})
type Ring = NonNullable<Awaited<ReturnType<typeof ringed>>>

/** 等圈停下來，而且手指真的按得到。 */
async function next(p: Page, done: () => Promise<boolean>): Promise<Ring | null> {
  let last = '', same = 0, why = '沒有圈'
  for (let n = 0; n < 24; n++) {
    await p.waitForTimeout(250)
    if (await done()) return null
    // 綜合挑戰先自己想，想不起來才圈。
    const stuck = p.getByRole('button', { name: '想不起來？' })
    if (await stuck.count() && await stuck.isVisible() && !await p.locator('dialog[open], .panel').count()) await stuck.tap().catch(() => {})
    const at = await ringed(p)
    if (at?.covered) { why = `圈了「${at.name}」，但被 ${at.by} 蓋住`; last = ''; continue }
    if (!at) { why = '沒有圈'; last = ''; continue }
    const now = `${at.tag} ${at.name} ${Math.round(at.y)}`
    if (now === last && ++same >= 1) return at
    if (now !== last) same = 0
    last = now
  }
  throw new Error(why)
}

const tap = (p: Page, at: { x: number; y: number }) => p.touchscreen.tap(at.x, at.y)
/** 圈到這個字的時候，人會做的事；沒有寫的就是按一下。 */
type Hand = Record<string, (p: Page, at: Ring) => Promise<unknown>>

/** 用手機照圈從頭做完一步：只按圈起來的，要打的字、要選的照下面那一串。同一個東西圈了三次還沒做到，就是卡住了。 */
export async function tapRings(p: Page, key: string, i: number, log: (what: string) => void = () => {}) {
  const done = async () => await p.locator('.practice-dots [data-done=true]').count() > i && (await p.locator('.practice-dots button').nth(i).getAttribute('data-done')) === 'true'
  const hand = HAND[key] ?? {}, times = new Map<string, number>()
  for (let n = 0; n < 30; n++) {
    if (await done()) return
    const at = await next(p, done)
    if (!at) return
    log(at.name || at.tag)
    const own = Object.entries(hand).find(([name]) => (at.name || at.tag).includes(name))
    if (own) { await own[1](p, at); await p.waitForTimeout(300); continue }
    const box = p.locator('[data-next]').first()
    // 要打什麼：手機上寫在圈的旁邊，或下面那一串標出來的那一個。
    const cue = p.locator('.practice-cue:popover-open'), li = p.locator('.practice-way li[data-now] .act')
    const text = await cue.count() ? await cue.innerText() : await li.count() ? await li.first().innerText() : ''
    const what = `${at.tag} ${at.name} ${text} ${at.tag === 'TD' ? Math.round(at.x) + ',' + Math.round(at.y) : ''}`, count = (times.get(what) ?? 0) + 1
    times.set(what, count)
    if (count > 3) throw new Error(`一直圈「${at.name}」${text}`)
    if (at.tag === 'SELECT') await box.selectOption(await box.locator('option').evaluateAll((all, v) => (all as HTMLOptionElement[]).find((o) => o.textContent!.includes(v))?.value ?? `沒有「${v}」`, text))
    else if (/^(INPUT|TEXTAREA)$/.test(at.tag) && !['checkbox', 'radio'].includes(at.type)) { await tap(p, at); await box.fill(text) }
    else if (at.tag === 'TD') {
      await tap(p, at)
      // 要勾的按一下就好，再按會取消。
      if (text) await typeIn(p, at, text)
    } else await tap(p, at)
    await p.waitForTimeout(300)
  }
  throw new Error('按了 30 次還沒做到')
}

/** 點了一格以後打字；手機上要再點一次才打得了。 */
async function typeIn(p: Page, at: Ring, text: string) {
  const writing = () => p.evaluate(() => !!document.activeElement?.matches('.grid td :is(input, textarea)'))
  await p.waitForTimeout(150)
  if (!await writing()) { await tap(p, at); await p.waitForTimeout(150) }
  if (await writing()) await p.keyboard.press('Control+a')
  await p.keyboard.type(text); await p.waitForTimeout(200); await p.keyboard.press('Enter')
}

/** 圈到這裡時，人要拿檔案、拖曳或自己判斷的。 */
const later = (day: string) => async (p: Page, at: Ring) => { await tap(p, at); if (at.tag === 'INPUT') await p.locator('[data-next]').fill(day) }
export const HAND: Record<string, Hand> = {
  '1/import': {
    下載練習檔: async (p, at) => { const file = p.waitForEvent('download'); await tap(p, at); sheet = await (await file).path() },
    選擇檔案: async (p, at) => { const pick = p.waitForEvent('filechooser'); await tap(p, at); await (await pick).setFiles({ name: '練習-測試紀錄.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync(sheet) }) },
  },
  '10/move': {
    '↓': async (p, at) => { const file = p.waitForEvent('download'); await tap(p, at); const got = await file; olds.push({ name: got.suggestedFilename(), mimeType: 'application/octet-stream', buffer: readFileSync(await got.path()) }) },
    選擇檔案: async (p, at) => { const pick = p.waitForEvent('filechooser'); await tap(p, at); await (await pick).setFiles(olds.splice(0)) },
  },
  '2/fill': { 送出: async (p) => {
    const form = p.locator('.form-sheet'), name = form.getByLabel(/^測試/).first()
    if (!await name.inputValue()) { await name.fill('SP-041 第 4 次'); await form.getByLabel(/^結果/).tap(); await p.locator('.choices').getByText('未達標', { exact: true }).tap() }
    else await form.getByLabel(/^原因/).fill('背景整理太久')
    await form.getByRole('button', { name: '送出' }).tap()
  } },
  '6/gantt': { 預計完成日: later('2027/01/06') },
  '6/order': { 開始日: later('2027/01/07') },
  '9/plan': { '2026/12/30': (p, at) => typeIn(p, at, '2027/1/6'), '2026/12/31': (p, at) => typeIn(p, at, '2027/1/7'), '2027/01/05': (p, at) => typeIn(p, at, '2027/1/12') },
}
let sheet = ''
const olds: { name: string; mimeType: string; buffer: Buffer }[] = []
