// 盲測：試用者只看得到截圖，用這個指令操作瀏覽器。
//   node ux/try.ts serve <成績檔.jsonl>     在背景執行
//   node ux/try.ts start <任務> [手機]      開始，印出目標；加上「手機」就用手機大小的畫面做
//   node ux/try.ts click <x> <y>            另有 doubleclick、rightclick、drag、type、key、scroll、choose、file、look
//   node ux/try.ts as <看／改／管>      換一個人看同一份資料，前一個人的畫面留著（驗收用）
//   node ux/try.ts ai <要說的話>            跟任務裡的 AI 助理說話；話裡寫「（貼上）」就會換成剪貼簿的內容
//   node ux/try.ts open <網址>             點 AI 助理給的連結
//   node ux/try.ts done [感想] ／ giveup [原因]
//   node ux/try.ts rate <好不好用 1-5> <走錯幾次> [看不懂的字句或卡住的地方]
// 同時進行好幾位試用者時，用 UX_TRY_PORT 與 UX_DATABASE_URL 分開。成績用 ux/score.ts 統計。
import { appendFileSync, mkdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, FileChooser, Page } from 'playwright-core'
import { fingerDrag, Person, typeText } from './person.ts'
import { ACCEPT } from './accept.ts'
import { BIG } from './big.ts'
import { GUIDES } from './guides.ts'
import { skim } from './words.ts'
import { EDITING } from './editing.ts'
import { LIFE } from './life.ts'
import { HARDER } from './harder.ts'
import { KEEPER } from './keeper.ts'
import { TAUGHT } from './taught.ts'
import { MIXED } from './mixed.ts'
import { NEWER } from './newer.ts'
import { MEASURING } from './measuring.ts'
import { MESSY } from './messy.ts'
import { ROLES } from './roles.ts'
import { SCENARIOS } from './scenarios.ts'
import { TASKS as SHORT, type Task } from './tasks.ts'
import { launch, newWorld } from './world.ts'

const TASKS = [...SHORT, ...SCENARIOS, ...HARDER, ...MESSY, ...EDITING, ...BIG, ...ROLES, ...GUIDES, ...LIFE, ...MIXED, ...NEWER, ...MEASURING, ...ACCEPT, ...KEEPER, ...TAUGHT]

const PORT = Number(process.env.UX_TRY_PORT ?? 4555)
const [command = '', ...args] = process.argv.slice(2)

if (command !== 'serve') {
  const res = await fetch(`http://127.0.0.1:${PORT}`, { method: 'POST', body: JSON.stringify([command, ...args]) }).catch(() => null)
  console.log(res ? await res.text() : '瀏覽器沒有在執行。')
  process.exit(res?.ok ? 0 : 1)
}

const shots = join(tmpdir(), 'tabloom-ux', String(PORT))
// 清掉前一位的截圖，才不會先看到答案。
rmSync(shots, { recursive: true, force: true }); mkdirSync(shots, { recursive: true })
const browser: Browser = await launch()
process.on('SIGTERM', () => process.exit())
let now: { task: Task; world: Awaited<ReturnType<typeof newWorld>>; person: Person; page: Page; log: string[]; chooser: FileChooser | null; started: number; /** 每一步按下去到畫面不再變動，花了幾毫秒。 */ waits: number[]; typed: number } | null = null
let shot = 0

// 數畫面變動了幾次。畫面裡的時鐘停在固定的日子，所以時間在這裡量。
const watch = () => {
  const w = window as { changed?: number }
  w.changed = 0
  const start = () => new MutationObserver(() => { w.changed!++ }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  if (document.documentElement) start(); else document.addEventListener('readystatechange', start, { once: true })
}
/** 等到畫面停下來，回傳從 since 到最後一次變動花了幾毫秒；誤差約 50 毫秒。 */
async function settle(page: Page, since: number) {
  let last = since, seen = -1
  for (const end = since + 10_000; Date.now() < end;) {
    const changed = await page.evaluate(() => (window as { changed?: number }).changed ?? 0).catch(() => -2)
    if (changed !== seen) { if (seen !== -1 || changed) last = Date.now(); seen = changed }
    if (Date.now() - last > 400 && !busy.size) break
    await page.waitForTimeout(40)
  }
  return last - since
}
/** 還沒回來的查詢；一直開著等通知的那種不算。 */
const busy = new Set<object>()

const look = async () => {
  await now!.page.waitForTimeout(350)
  // 導覽示範按哪裡時會自己往下走，等它停下來；人看得到後面的，截圖看不到。
  await now!.page.waitForFunction(() => !document.querySelector('.tour[aria-busy=true]'), undefined, { timeout: 5000 }).catch(() => {})
  // 只掃過畫面的試用者看不到說明，只看得到按鈕、名稱和數字。
  if (process.env.UX_TRY_SKIM) await skim(now!.page)
  const path = join(shots, `${String(++shot).padStart(4, '0')}.png`)
  await now!.page.screenshot({ path, scale: 'css' })
  return `畫面：${path}`
}

/** 每個身分各自的畫面。 */
const people = new Map<string, { page: Page; person: Person }>()

async function prepare(page: Page, task: Task) {
  busy.clear()
  page.on('request', (r) => { if (['fetch', 'xhr'].includes(r.resourceType())) busy.add(r) })
  page.on('requestfinished', (r) => { busy.delete(r) }).on('requestfailed', (r) => { busy.delete(r) })
  await page.addInitScript(watch); await page.evaluate(watch)
  if (task.phone) {
    // 真的手機會跳出系統的日期選單，這裡的瀏覽器畫不出來，改成念給試用者聽。
    const stub = () => { HTMLInputElement.prototype.showPicker = function () { (window as { picker?: HTMLInputElement }).picker = this } }
    await page.addInitScript(stub); await page.evaluate(stub)
  }
  page.on('filechooser', (c) => { if (now?.page === page) now.chooser = c })
  return page
}

async function start(id: string, device?: string) {
  const found = TASKS.find((t) => t.id === id), task = found && device === '手機' ? { ...found, phone: true } : found
  if (!task) return `沒有這個任務。可以選：${TASKS.map((t) => t.id).join('、')}`
  const old = now
  now = null
  await old?.page.context().close()
  await old?.world.close()
  const world = await newWorld({ big: task.big, /* 叫 me 的話，「等 me 同意」會被看成等自己。大資料的範本已經建好帳號。 */ ...(!task.big && task.id !== '看整個平台' && { me: 'lin@example.com' }), ...(task.company && { oidc: { issuer: 'https://sso.tabloom.example', clientId: 'x', clientSecret: 'x' } }) })
  await task.before?.(world.call, world.pool, world.colleague)
  const page = await prepare(await world.open(browser, { ...task, home: true, tour: task.first }), task)
  now = { task, world, page, person: new Person(page), log: [], chooser: null, started: Date.now(), waits: [], typed: 0 }
  people.clear(); people.set(task.as === 'view' ? '看' : task.as === 'edit' ? '改' : '管', { page, person: now.person })
  if (task.clipboard) await page.evaluate((t) => navigator.clipboard.writeText(t), task.clipboard)
  return `目標：${task.goal}\n${await look()}`
}

async function act(name: string, a: string[]): Promise<string> {
  if (!now) return '請先開始一個任務。'
  const { page, person, task } = now
  const [x, y] = a.map(Number) as [number, number]
  const seen = person.downloads.length
  await page.evaluate(() => { (window as { changed?: number }).changed = 0 }).catch(() => {})
  let note = '', since = Date.now()
  switch (name) {
    case 'look': return look()
    case 'as': {
      const who = a[0] ?? '', as = ({ 看: 'view', 改: 'edit', 管: undefined } as const)[who as '看']
      if (!['看', '改', '管'].includes(who)) return '寫法：as 看、as 改 或 as 管'
      if (!people.has(who)) {
        const page = await prepare(await now.world.open(browser, { ...task, as, email: who === '看' ? 'reader@example.com' : 'editor@example.com', home: true }), task)
        people.set(who, { page, person: new Person(page) })
      }
      Object.assign(now, people.get(who)!, { chooser: null })
      busy.clear()
      await now.page.bringToFront()
      return look()
    }
    case 'click': {
      // 系統的下拉選單不會出現在截圖裡，所以把選項念出來。
      const options = await page.evaluate(([px, py]) => {
        const el = document.elementFromPoint(px!, py!)?.closest('select, label')
        const select = el instanceof HTMLSelectElement ? el : null
        return select && !select.disabled ? [...select.options].map((o) => (o.parentElement instanceof HTMLOptGroupElement ? `${o.parentElement.label}：${o.text}` : o.text)) : null
      }, [x, y])
      await page.mouse.click(x, y)
      if (options) { await page.keyboard.press('Escape').catch(() => {}); note = `下拉選單打開了，選項有：${options.map((o) => o || '（空白）').join('、')}。用 choose ${x} ${y} <選項> 選取。` }
      break
    }
    case 'choose':
      if (await page.evaluate((day) => {
        const el = (window as { picker?: HTMLInputElement }).picker
        if (!el?.isConnected) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!/* 手機的日期加時間選單一定帶著幾點。 */.set!.call(el, el.type === 'datetime-local' && !day.includes('T') ? `${day}T09:00` : day.slice(0, el.type === 'date' ? 10 : undefined)); el.dispatchEvent(new Event('input', { bubbles: true }))
        delete (window as { picker?: HTMLInputElement }).picker
        return true
      }, `${(a[2] ?? '').split(/[/-]/).map((n) => n.padStart(2, '0')).join('-')}${a[3] ? `T${a[3].padStart(5, '0')}` : ''}`)) break
      await page.evaluate(([px, py]) => { document.querySelector('[data-ux]')?.removeAttribute('data-ux'); document.elementFromPoint(px as number, py as number)?.closest('select')?.setAttribute('data-ux', '') }, [x, y])
      const grouped = await page.locator('select[data-ux] optgroup').count() > 0
      await page.locator('select[data-ux]').selectOption({ /* 念出來時帶著分組的名稱。 */ label: a.slice(2).join(' ').replace(/^[^：]+：/, (g) => (grouped ? '' : g)) }, { timeout: 2000 })
      break
    case 'doubleclick': await page.mouse.dblclick(x, y); break
    case 'drag': {
      const [, , tx, ty] = a.map(Number) as [number, number, number, number]
      if (task.phone) { // 真的手指會一邊拖一邊看，所以放開前也給看一眼。
        let path = ''
        await fingerDrag(page, [x, y], [tx, ty], { before: async () => { path = `放開前的${await look()}` } })
        note = path; break }
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move((x + tx) / 2, (y + ty) / 2, { steps: 5 }); await page.mouse.move(tx, ty, { steps: 5 }); await page.mouse.up()
      break
    }
    case 'type': await typeText(page, a.join(' ')); now.typed += a.join(' ').length; since = Date.now(); break
    case 'key': await page.keyboard.press(a[0]!); break
    case 'scroll': await page.mouse.move(x, y); await page.mouse.wheel(Number(a[3] ?? 0), Number(a[2])); break
    case 'rightclick': await page.mouse.click(x, y, { button: 'right' }); break
    case 'file': {
      if (!now.chooser || !a.length || a.some((name) => task.files?.[name] === undefined)) return '現在沒有開著選擇檔案的視窗，或桌面上沒有這個檔案。'
      if (a.length > 1 && !now.chooser.isMultiple()) return '這個視窗一次只能選一個檔案。'
      await now.chooser.setFiles(a.map((name) => ({ name, mimeType: name.endsWith('.png') ? 'image/png' : 'text/csv', buffer: Buffer.from(task.files![name]!) })))
      now.chooser = null
      break
    }
    case 'ai': {
      if (!task.assistant) return '這個任務沒有 AI 助理。'
      const message = a.join(' ').replaceAll('（貼上）', await page.evaluate(() => navigator.clipboard.readText()))
      note = `AI 助理說：${await task.assistant(message, now.world.call)}`
      break
    }
    case 'open': {
      if (!URL.canParse(a[0] ?? '')) return '寫法：open <網址>'
      const to = new URL(a[0]!)
      await page.goto(`${now.world.origin}${to.pathname}${to.hash}`)
      break
    }
    case 'rate': {
      const [ease, wrong] = a.map(Number)
      if (!(ease! >= 1 && ease! <= 5) || !(wrong! >= 0)) return '寫法：rate <好不好用，1 很難到 5 很簡單> <走錯幾次> <卡住的地方>'
      appendFileSync(args[0]!, JSON.stringify({ task: task.id, 好用: ease, 走錯: wrong, 卡住: a.slice(2).join(' ') }) + '\n')
      return '已記錄。'
    }
    case 'done': case 'giveup': {
      person.answer = a.join(' ')
      const problem = await task.check(now.world.pool, person)
      const result = { task: task.id, 手機: !!task.phone, 完成: !problem, 自認完成: name === 'done', 原因: problem, 步數: person.steps, 秒: Math.round((Date.now() - now.started) / 1000), 反應: now.waits, 字數: now.typed, 感想: a.join(' '), 操作: now.log }
      appendFileSync(args[0]!, JSON.stringify(result) + '\n')
      return '已記錄。'
    }
    default: return `沒有「${name}」這個操作。`
  }
  // 拖曳本來就要花時間按住，選檔案的視窗也不算畫面的反應。
  if (!['scroll', 'drag', 'ai', 'file', 'open'].includes(name)) now.waits.push(await settle(page, since))
  if (name !== 'scroll') person.steps++
  now.log.push([name, ...a].join(' '))
  // 報告要先把清單讀完才會印。
  if (await page.locator('[data-printing]').count()) await page.locator('html[data-print]').waitFor({ timeout: 9000 }).catch(() => {})
  if (name === 'click' && await page.evaluate(() => !!(window as { picker?: HTMLInputElement }).picker?.isConnected)) note = `手機跳出選日期的月曆（截圖裡看不到）。用 choose ${x} ${y} <年/月/日> 點選那一天，例如 choose ${x} ${y} 2026/1/5。`
  let screen = await look()
  if (a[0]?.toLowerCase() === 'control+p' || await page.evaluate(() => { const p = document.documentElement.dataset.print; delete document.documentElement.dataset.print; return p })) {
    await person.print()
    const paper = join(shots, `${String(++shot).padStart(4, '0')}-print.png`)
    // 只拍紙的範圍，旁邊的空白不是紙的一部分。
    const { x = 0, width } = await page.evaluate(() => { const r = document.querySelector('[data-printing]')?.getBoundingClientRect(); return r ? { x: r.x, width: r.width } : {} as { x?: number; width?: number } })
    const height = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))
    await page.screenshot({ path: paper, fullPage: true, scale: 'css', ...(width && { clip: { x, y: 0, width: Math.ceil(width), height } }) })
    await person.countSheets()
    await page.emulateMedia({ media: null })
    await page.evaluate(() => dispatchEvent(new Event('afterprint')))
    // 印完畫面會恢復原狀，要重新看一次。
    screen = `電腦跳出列印視窗，你按下「列印」，印出來的紙是：${paper}\n${await look()}`
  }
  if (now.chooser) note = `電腦跳出選擇檔案的視窗。桌面上有：${Object.keys(task.files ?? {}).join('、') || '沒有檔案'}。用 file <檔名> 選取；一次選好幾個時，檔名用空白隔開。`
  if (person.downloads.length > seen) note += `瀏覽器下載了「${person.downloads.at(-1)!.name}」。`
  return [note, screen].filter(Boolean).join('\n')
}

// 截圖要一次一個，所以指令排隊執行。
let queue: Promise<unknown> = Promise.resolve()
createServer((req, res) => {
  let body = ''
  req.on('data', (d) => { body += d })
  req.on('end', () => {
    queue = queue.then(async () => {
      const [name, ...a] = JSON.parse(body) as string[]
      try {
        res.end(await (name === 'start' ? start(a[0]!, a[1]) : act(name!, a)))
      } catch (e) {
        res.statusCode = 500
        res.end(`操作失敗：${(e as Error).message.split('\n')[0]}`)
      }
    })
  })
}).listen(PORT, '127.0.0.1', () => console.log('可以開始了。'))
