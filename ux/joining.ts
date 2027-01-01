import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Page } from 'playwright-core'
import { createPool } from '../server/db.ts'
import { launch, newWorld } from './world.ts'

/**
 * node ux/joining.ts：系統對接有沒有達到指標，沒達到就以 1 結束。需要 UX_DATABASE_URL，以及裝了 requests 的 python3。
 * AI 準備申請，本人送出（重要的表與資料庫帳號要核可）、本人領金鑰，再把複製到的內容原封不動拿去接；四種情形、電腦與手機各走一次。
 */
const MAX_TAKE = 2, run = promisify(execFile), browser = await launch()
const ways = {
  read: { name: '查詢', args: { tables: [{ table: '測試計畫', fields: ['計畫編號', '進度'] }] } },
  important: { name: '查詢重要的表', args: { tables: [{ table: '測試計畫', fields: ['計畫編號', '進度'] }] } },
  write: { name: '寫入', args: { tables: [{ table: '測試計畫', match: ['計畫編號'], fields: ['進度'] }] } },
  account: { name: '資料庫帳號', args: {} },
} as const
const results: Record<string, string | number>[] = [], leaks: string[] = []
const logged: string[] = []
for (const k of ['log', 'info', 'warn', 'error'] as const) { const was = console[k].bind(console); console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); was(...a) } }

for (const phone of [false, true]) for (const [kind, { name, args }] of Object.entries(ways)) {
  const way = kind === 'important' ? 'read' : kind as 'read' | 'write' | 'account', approve = kind === 'important' || way === 'account'
  const world = await newWorld(), seen: { where: string; text: string }[] = []
  let error = '', clicks = 0, take = 0, ask = 0, stop = ''
  try {
    await world.call('POST', '/tables', { name: '測試計畫', fields: [{ name: '計畫編號', kind: 'text' }, { name: '進度', kind: 'number' }] })
    await world.call('POST', '/tables/測試計畫/rules', { kind: 'unique', fields: ['計畫編號'] })
    if (kind === 'important') await world.call('PUT', '/tables/測試計畫/gate', { fields: 'all', add: true, del: true, only: null, people: [] })
    const mine = await world.open(browser, { phone, as: 'edit', email: 'rd@example.com' }), boss = await world.open(browser, { phone })
    for (const p of [mine, boss]) { p.setDefaultTimeout(8000); p.on('request', (r) => seen.push({ where: '網址', text: r.url() })); p.on('framenavigated', (f) => seen.push({ where: '網址', text: f.url() })) }
    const api = (p: Page, method: string, path: string, body?: object) => p.evaluate(async ([m, u, b]) => { const r = await fetch(u!, { method: m!, headers: { 'content-type': 'application/json' }, ...(b && { body: b }) }); const t = await r.text(); if (!r.ok) throw new Error(t); return t }, [method, `/api/databases/1${path}`, body ? JSON.stringify(body) : ''])
    const press = async (p: Page, label: string) => { await p.getByRole('button', { name: label, exact: true }).click(); clicks++ }
    const { token: ai } = JSON.parse(await api(mine, 'POST', '/my-keys', { name: '我的 AI', tables: ['測試計畫'], write: false, create: false, days: 30 })) as { token: string }
    const tool = async (tool: string, input: object) => {
      const text = await mine.evaluate(async ([t, b]) => (await fetch('/mcp', { method: 'POST', credentials: 'omit', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: b! })).text(), [ai, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: input } })])
      seen.push({ where: '對話', text })
      const { result } = JSON.parse(text)
      if (result.isError) throw new Error(result.content[0].text)
      return result.structuredContent
    }
    await tool('connect_guide', { way, ...(way !== 'account' && { table: '測試計畫' }) })
    const { link } = await tool('prepare_connection', { way, system: '每晚測試', purpose: '每晚更新進度', ...args })
    const box = mine.getByRole('textbox', { name: way === 'account' ? '連線資料' : '金鑰' })
    // 點 AI 給的連結算一下。
    await mine.goto(link.replace(/^http:\/\/[^/]+/, world.origin)); clicks++
    if (way === 'account') { await mine.getByRole('radio', { name: '只有我自己用' }).check(); clicks++ }
    await press(mine, '送出')
    ask = clicks
    if (approve) {
      await mine.getByText('等 me 核可').waitFor()
      await boss.goto(`${world.origin}/#1?links=list`)
      await boss.getByRole('button', { name: '核可', exact: true }).click()
      await boss.getByText('自己來拿').waitFor()
      seen.push({ where: '核可的人的畫面', text: await boss.content() })
      const ready = (await tool('connect_guide', {})).mine[0].link as string
      clicks = 0
      await mine.goto(`${world.origin}/health`)
      await mine.goto(ready.replace(/^http:\/\/[^/]+/, world.origin)); clicks++
    } else clicks = 1
    await box.waitFor()
    await press(mine, '複製')
    take = clicks
    await mine.getByRole('button', { name: '已複製' }).waitFor()
    const text = await mine.evaluate(() => navigator.clipboard.readText())
    const secret = /Bearer ([\w-]+)/.exec(text)?.[1] ?? /密碼：(\S+)/.exec(text)![1]!

    // 原封不動拿去用；只把測試用的網址換成這台電腦連得到的。
    const here = (t: string) => t.replaceAll(/http:\/\/data\.tabloom\.example(:\d+)?/g, world.origin.replace(/\/\/[^:]+/, '//127.0.0.1')), host = new URL(world.origin).host
    const connect = async () => {
      if (way === 'account') {
        const pool = createPool({ connectionString: /連線字串：(\S+)/.exec(text)![1]!, max: 1 })
        try { await pool.query('select "進度" from "測試計畫"') } finally { await pool.end() }
      } else if (way === 'write') {
        const code = here(text).replace('HEAD = {', `HEAD = {"Host": "${host}", `).replaceAll(/print\(r\.json\(\)\)/g, 'r.raise_for_status(); print(r.json())')
        await run('python3', ['-c', code])
      } else {
        const code = `import requests\nr = requests.get("${here(/OpenAPI\）：(\S+)/.exec(text)![1]!)}", headers={"Host": "${host}"}); r.raise_for_status(); base = r.json()["servers"][0]["url"]\nr = requests.post("${world.origin.replace(/\/\/[^:]+/, '//127.0.0.1')}/api/v1/tables/測試計畫/query", headers={"Host": "${host}", "Authorization": "Bearer ${secret}"}, json={}); r.raise_for_status()`
        await run('python3', ['-c', code])
      }
    }
    await connect()
    if (way === 'write' && !(await world.pool.query('select from "測試計畫"')).rowCount) throw new Error('程式說成功，資料卻沒有進來')

    await tool('connect_guide', {})
    for (const p of ['/integrations', '/integrations/news', '/access-events']) for (const who of p === '/access-events' ? [boss] : [mine, boss]) seen.push({ where: '紀錄與清單', text: await api(who, 'GET', p) })
    seen.push({ where: '瀏覽器留下的', text: await mine.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])) })
    // 先確定這個找法真的找得到：領金鑰的那一頁一定有。
    if (!(await box.inputValue()).includes(secret)) throw new Error('量的方法壞了：領金鑰的畫面上找不到金鑰')
    // 停用後，下一次就連不進來。
    const { rows: [t] } = await world.pool.query<{ id: string }>(`select id::text from tabloom.${{ read: 'keys', write: 'programs', account: 'accounts' }[way]!} order by id desc limit 1`)
    await api(mine, 'POST', `/links/${way}/${t!.id}/pause`, {})
    stop = await connect().then(() => '還連得進來', () => '馬上擋下')
    for (const { rel } of (await world.pool.query<{ rel: string }>(`select format('%I.%I', schemaname, tablename) as rel from pg_tables where schemaname in ('tabloom', 'public')`)).rows) for (const r of (await world.pool.query<{ t: string }>(`select x::text as t from ${rel} x`)).rows) seen.push({ where: `設定資料庫 ${rel}`, text: r.t })
    seen.push(...logged.map((text) => ({ where: '伺服器的紀錄', text })))
    for (const s of seen) if (s.text.includes(secret)) leaks.push(`${name}：${s.where}`)
  } catch (e) { error = String(e instanceof Error ? e.message : e).slice(0, 400) } finally { await world.close() }
  results.push({ 裝置: phone ? '手機' : '電腦', 接法: name, '申請點幾下': ask, '領金鑰點幾下': take, 一次接通: error ? `沒有：${error}` : '有', 停用: stop, 查過幾處: seen.length })
}
await browser.close()
console.table(results)
const bad = results.filter((r) => r['一次接通'] !== '有' || r['停用'] !== '馬上擋下' || Number(r['領金鑰點幾下']) > MAX_TAKE)
console.log(`一次接通 ${results.filter((r) => r['一次接通'] === '有').length}/${results.length}；領金鑰最多 ${Math.max(...results.map((r) => Number(r['領金鑰點幾下'])))} 下（上限 ${MAX_TAKE}）；金鑰外露 ${leaks.length} 處${leaks.length ? `：${[...new Set(leaks)].join('、')}` : ''}`)
process.exit(bad.length || leaks.length ? 1 : 0)
