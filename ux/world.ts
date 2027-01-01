import { fakeMail } from './smtp.ts'
import type { AddressInfo } from 'node:net'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { chromium, devices } from 'playwright-core'
import { createApp, type AppOptions } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { addDemo } from '../server/learn/demo.ts'
import { fillProjects } from './projects.ts'
import { dropRole } from '../server/access/roles.ts'

// 每次都會清空這個資料庫，不要指向有資料的資料庫。
const URL_ = process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux'

/** 資料很多的範本，由 ux/big.ts 建立。 */
export const TEMPLATE = `${new URL(URL_).pathname.slice(1).replace(/\d+$/, '')}_big`

// 用像正式站的網址，畫面才和同事實際看到的一樣；localhost 會多出只給試用環境看的提醒。
export const HOST = 'data.tabloom.example'
export const launch = () => chromium.launch({
  // CI 用系統的 Chrome；其他環境用 CHROME_PATH 指定。
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  // 剪貼簿只有加密連線能用，測試時當作有加密。
  args: ['--lang=zh-TW', `--host-resolver-rules=MAP ${HOST} 127.0.0.1`, `--unsafely-treat-insecure-origin-as-secure=*.tabloom.example`, /* 截這個畫面時不必等人按「允許」，沒有人看得到那個視窗。 */ '--auto-accept-this-tab-capture'],
})

async function copyTemplate() {
  const name = new URL(URL_).pathname.slice(1)
  const admin = createPool({ connectionString: Object.assign(new URL(URL_), { pathname: '/postgres' }).href })
  try {
    const { rows } = await admin.query('select from pg_database where datname = $1', [TEMPLATE])
    if (!rows.length) throw new Error(`先用 node ux/big.ts 建立資料很多的範本「${TEMPLATE}」。`)
    await admin.query(`drop database if exists "${name}" with (force)`)
    await admin.query(`create database "${name}" template "${TEMPLATE}"`)
  } finally { await admin.end() }
}

/** 全新的 tabloom：一位剛登入的使用者與示範資料庫。 */
/** 送到 Teams 的訊息；測試時不會真的送出。 */
export const sent: string[] = []

export async function newWorld({ port = 0, oidc, demo = true, big = false, playground = false, me: email = 'me@example.com', ordering, provisioner, sendHook, directory, voice }: { /** 語音辨識的服務。 */ voice?: AppOptions['voice']; /** 管理者的帳號。 */ me?: string; port?: number; demo?: boolean; /** 測試區：大家共用、每天重建的示範資料；manual 只在管理員按了才重建。 */ playground?: boolean | 'manual'; /** 從資料很多的範本複製一份。 */ big?: boolean } & Pick<AppOptions, 'oidc' | 'ordering' | 'provisioner' | 'sendHook' | 'directory'> = {}) {
  if (big) await copyTemplate()
  const pool = createPool({ connectionString: URL_ })
  // 上一個測試關掉畫面時，伺服器可能還在查最後一次；等它的連線都結束再清空，不然兩邊會互相卡住。
  for (let i = 0; !big && i < 50; i++) {
    const { rows: [r] } = await pool.query<{ n: number }>('select count(*)::int as n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()')
    if (!r!.n) break
    await new Promise((done) => setTimeout(done, 100))
  }
  if (!big) {
    const wipe = () => pool.query('drop schema if exists tabloom cascade; drop schema if exists public cascade; create schema public')
    // 電腦很忙時等不到就先清了，撞在一起的話 PostgreSQL 會擋下其中一邊（40P01），再清一次。
    await wipe().catch(async (e: { code?: string }) => { if (e.code !== '40P01') throw e; await new Promise((done) => setTimeout(done, 1000)); await wipe() })
  }
  // 測試區重建前留下的那一份。
  if (!big) for (const { name } of (await pool.query<{ name: string }>(`select nspname as name from pg_namespace where nspname ~ '^tabloom_(next|before)_'`)).rows) await pool.query(`drop schema "${name}" cascade`)
  const url = `http://${HOST}:${port || 3000}`
  const mail = await fakeMail()
  const tabloom = await createApp({ playground: playground ? URL_ : null, playgroundDaily: playground !== 'manual', mail: mail.options, pool, secret: 'x'.repeat(32), url, oidc, ordering, provisioner, sendHook, directory, voice, post: async (_, body) => { sent.push(body); return { status: 202 } } })
  const { app, auth } = tabloom
  // 每個人都當作看過新手導覽，才不會擋住要測的畫面；要測導覽的用 open 的 tour。
  await pool.query(`alter table tabloom.users alter column display set default '{"toured":[]}'; update tabloom.users set display = display || '{"toured":[]}'`)
  if (!big) await auth.acceptInvite(await auth.invite(email, true), 'ux-password-1')
  const { rows: [me] } = await pool.query<{ id: string }>('select id::text from tabloom.users')
  const { token } = await auth.startSession(me!.id)
  if (big) await pool.query('update tabloom.databases set database = current_database()')
  else if (demo) await addDemo(tabloom, pool, url, URL_, me!.id, playground ? undefined : fillProjects)
  else {
    const to = new URL(URL_)
    const res = await app.inject({ method: 'POST', url: '/api/databases', headers: { host: `${HOST}:3000`, cookie: `tabloom_session=${token}` },
      payload: { name: '公司資料', host: to.hostname, port: Number(to.port || 5432), database: to.pathname.slice(1), schema: 'public', ssl: 'disable', username: to.username, password: to.password } })
    if (res.statusCode >= 400) throw new Error(res.body)
  }
  await app.listen({ port, host: '127.0.0.1' })
  const origin = `http://${HOST}:${(app.server.address() as AddressInfo).port}`

  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, /** 用金鑰從外面呼叫，像 AI 助理一樣。 */ key?: string) => {
    const { rows: [d] } = await pool.query<{ id: string }>('select id::text from tabloom.databases')
    const res = await app.inject({ method, url: encodeURI(key ? `/api/v1${path}` : `/api/databases/${d!.id}${path}`), payload, headers: { host: `${HOST}:3000`, ...(key ? { authorization: `Bearer ${key}` } : { cookie: `tabloom_session=${token}` }) } })
    if (res.statusCode >= 400) throw new Error(res.body)
    return res.json()
  }

  // 角色屬於整個伺服器，清空資料庫時不會消失。
  const dropMembers = async () => {
    const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null union all select username from tabloom.accounts union all select username from tabloom.keys union all select username from tabloom.shares')
    for (const m of rows) await dropRole(pool, m.username)
  }

  /** 受邀的同事，用 tabloom 建立的帳號連線。 */
  const addMember = async (access: 'view' | 'edit', email = 'reader@example.com') => {
    const { rows: [d] } = await pool.query<{ id: string }>('select id::text from tabloom.databases')
    const headers = { host: `${HOST}:3000`, cookie: `tabloom_session=${token}` }
    const res = await app.inject({ method: 'POST', url: `/api/databases/${d!.id}/members`, payload: { email, access }, headers })
    return (await auth.acceptInvite(res.json().token, 'ux-password-2')).token
  }

  /** 另一位可以修改的同事，不開畫面，直接用他的身分做事。 */
  const colleague = async (email: string) => {
    const session = await addMember('edit', email)
    return async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) => {
      const { rows: [d] } = await pool.query<{ id: string }>('select id::text from tabloom.databases')
      const res = await app.inject({ method, url: encodeURI(`/api/databases/${d!.id}${path}`), payload, headers: { host: `${HOST}:3000`, cookie: `tabloom_session=${session}` } })
      if (res.statusCode >= 400) throw new Error(res.body)
      return res.json()
    }
  }

  // 先關掉畫面，不然還開著的連線會讓伺服器等不到結束。
  const contexts: BrowserContext[] = [], stretched: string[] = []
  const open = async (browser: Browser, { today, as, email, phone, first, like, home, tour }: { /** 同事的帳號；兩位同事一起開時要分開。 */ email?: string; /** 還沒看過新手導覽；沒有寫就當作看過，才不會擋住要測的畫面。 */ tour?: boolean; /** 用真正的今天；伺服器也會看今天是哪一天時才需要。 */ today?: boolean; /** 停在首頁；沒有寫就先打開第一張表，手機則打開清單。 */ home?: boolean; /** 同一個人在另一台電腦上打開。 */ like?: Page; /** guest 有帳號，但沒有人邀請。 */ as?: 'view' | 'edit' | 'guest'; phone?: boolean; /** 第一次進來，還沒看過開始的畫面。 */ first?: boolean } = {}): Promise<Page> => {
    const session = like ? (await like.context().cookies()).find((c) => c.name === 'tabloom_session')!.value : as === 'guest' ? (await auth.acceptInvite(await auth.invite('guest@example.com', false), 'ux-password-3')).token : as ? await addMember(as, email) : token
    if (tour) await pool.query(`update tabloom.users set display = display - 'toured'`)
    const context = await browser.newContext({
      locale: 'zh-TW', timezoneId: 'Asia/Taipei', permissions: ['clipboard-read', 'clipboard-write'],
      ...(phone ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 760 } }),
    })
    contexts.push(context)
    await context.addCookies([{ name: 'tabloom_session', value: session, url: origin }])
    // 示範資料的日期是固定的，所以「今天」也固定，結果才不會隨執行的日子改變。
    await context.clock.setFixedTime(today ? new Date() : '2026-12-28T10:00:00+08:00')
    // 測試用的瀏覽器沒有列印視窗，記下來由試用者或測試處理。
    await context.addInitScript(() => { window.print = () => { document.documentElement.dataset.print = '1' } })
    // 圖庫要看得到照片，但測試時不連到外面。
    await context.route('https://photos.tabloom.example/**', (route) => {
      const n = Number(/\d+/.exec(route.request().url())?.[0] ?? 0)
      return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"><rect width="40" height="30" fill="hsl(${n * 67} 35% 72%)"/><rect x="${8 + n % 3 * 2}" y="8" width="${24 - n % 4 * 3}" height="14" rx="2" fill="#fff"/><circle cx="20" cy="15" r="${3 + n % 3}" fill="hsl(${n * 67} 40% 45%)"/></svg>` })
    })
    // 打不開的照片馬上就失敗，不必等網路。
    await context.route('https://missing.tabloom.example/**', (route) => route.abort())
    if (!first) await context.addInitScript(() => localStorage.setItem('tabloom:welcomed', '1'))
    // 第一次用到某個功能時的提示，只有要測導讀時才出現，不然會擋住要測的畫面。
    if (!tour) await context.addInitScript(() => localStorage.setItem('tabloom:nudged', JSON.stringify({ told: ['find', 'edit', 'build', 'links', 'views', 'remind', 'share', 'out', 'admin'] })))
    // 甘特圖旁邊的「能做的幾件事」也一樣。
    if (!tour) await context.addInitScript(() => { if (!localStorage.getItem('tabloom:gantt-try')) localStorage.setItem('tabloom:gantt-try', '{"done":[],"shut":true}') })
    // 手機上有東西太寬時，整頁會被撐寬、往旁邊偏；自動操作照樣按得到，所以要另外看著。
    if (phone) await context.addInitScript(() => {
      // 只看整頁，不看裡面預覽紙張的那一格。
      if (self !== top) return
      let last = 0, before = 0
      setInterval(() => {
        // 列印時本來就是一張紙的寬度；量完紙張的那一瞬間也不算，連續兩次都一樣才是真的太寬。
        const now = document.querySelector('[data-printing]') ? 0 : innerWidth, steady = now === before
        before = now
        if (!now || !steady || now === last) return
        last = now
        const inside = (e: Element | null): boolean => !!e && (getComputedStyle(e).overflowX !== 'visible' && e.clientWidth <= 392 || inside(e.parentElement))
        const wide = [...document.body.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > 392 && !inside(e.parentElement)).slice(0, 4)
        console.debug(`WIDE ${innerWidth} ${wide.map((e) => `${e.tagName}.${e.getAttribute('class') ?? ''}`).join(' > ')}`)
      }, 150)
    })
    const page = await context.newPage()
    page.on('console', (m) => {
      const found = /^WIDE (\d+) (.*)/.exec(m.text()), size = page.viewportSize()
      if (found && size && Number(found[1]) > size.width + 2) stretched.push(`${found[1]}px：${found[2]}`)
    })
    // 畫面自己壞掉時整頁空白，把原因留在測試紀錄裡。
    page.on('pageerror', (e) => console.error(e.stack))
    await page.goto(origin)
    await page.locator(as === 'guest' && !playground ? '.empty' : '.home, .grid, .roster, .cards, .welcome').first().waitFor()
    if (!home && await page.locator('.home').count()) {
      if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
      else {
        await page.locator('.side-tables li button').first().click()
        // 等不到時寫出當時停在哪裡，才查得到原因。
        await page.locator('.grid').waitFor().catch(async (e) => { throw new Error(`按了第一張表，卻沒有打開：${decodeURI(page.url())}\n${(await page.locator('body').innerText()).slice(0, 800)}`, { cause: e }) })
      }
    }
    return page
  }
  const { hooks } = tabloom
  return { hooks, app, tidyWide: tabloom.tidyWide, pool, origin, url: URL_, call, colleague, addMember, open, close: async () => {
    // 瀏覽器先連好、還沒用到的連線會讓伺服器等上 30 到 60 秒才關得掉。
    for (const c of contexts) await c.close().catch(() => {})
    await dropMembers(); await app.close(); await pool.end(); await mail.close()
    if (stretched.length) throw new Error(`手機上整頁被撐寬了：${[...new Set(stretched)].join('；')}`)
  } }
}

/** 時間軸與日曆很少改的，電腦上收在「設定」，手機上收在「其他工具」，先打開才選得到。 */
export async function settings(page: Page) {
  if (page.viewportSize()!.width <= 760) { const more = page.getByRole('button', { name: '其他工具' })
    // 剛存好的訊息會蓋住它，點一下訊息就收起來。
    const said = page.locator('.toast[data-tap]'); if (await said.count()) { await said.click({ position: { x: 20, y: 12 } }).catch(() => {}); await said.waitFor({ state: 'detached' }) }
    if (await more.count()) await more.click(); return }
  const b = page.getByRole('button', { name: /^設定/ })
  if (await b.getAttribute('aria-expanded') !== 'true') await b.click()
}

/** 換到存好的畫面；手機上要先打開選單才看得到有哪些。 */
export async function view(page: Page, name: string) {
  const pick = page.getByRole('button', { name: /^換個畫面/ })
  if (page.viewportSize()!.width <= 760) {
    // 往下捲時這一排會收起來，捲回最上面就看得到。
    if (await page.locator('main[data-tuck]').count()) await page.evaluate(() => { for (const e of document.querySelectorAll('main *')) if (e.scrollTop) e.scrollTop = 0 })
    await pick.click()
  }
  const tab = page.locator('.tabs').getByText(name, { exact: true }).first(), more = page.locator('.views ~ .more-tabs > button')
  await tab.waitFor({ state: 'attached' })
  // 電腦上放不下的收在「等幾個」裡。
  if (await tab.evaluate((b) => b.hasAttribute('data-cut') || !!b.closest('[data-cut]'))) { await more.click(); await page.locator('.more-tabs .popover').getByText(name, { exact: true }).click() } else await tab.click()
}
