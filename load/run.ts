/**
 * 很多人同時使用：LOAD_URL=… LOAD_PEOPLE=50 LOAD_SECONDS=60 node load/run.ts
 * 每人做完一件事後停 LOAD_PAUSE 秒左右（預設 4）再做下一件。結束時核對改過的內容都在。
 * 沒達標時結束代碼是 1。LOAD_LOG 指定檔案時，每分鐘記一行，錯誤當下就記。
 */
import { appendFileSync } from 'node:fs'
import { ACTIONS, open, type Person } from './person.ts'
import { Browser, email, Failed, PEOPLE } from './world.ts'

const seconds = Number(process.env.LOAD_SECONDS ?? 60)
const pause = Number(process.env.LOAD_PAUSE ?? 4) * 1000
const LIMIT = 1000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 每一種操作的時間，每 2% 一格，跑再久也不占記憶體。 */
class Times {
  readonly #slots = new Map<number, number>()
  count = 0
  slow = 0
  max = 0
  add(ms: number) {
    const slot = Math.ceil(Math.log(Math.max(ms, 1)) / Math.log(1.02))
    this.#slots.set(slot, (this.#slots.get(slot) ?? 0) + 1)
    this.count++
    if (ms > LIMIT) this.slow++
    this.max = Math.max(this.max, ms)
  }
  at(share: number) {
    let left = this.count * share
    for (const [slot, n] of [...this.#slots].sort(([a], [b]) => a - b)) if ((left -= n) <= 0) return Math.min(1.02 ** slot, this.max)
    return this.max
  }
  get within() { return this.count ? 1 - this.slow / this.count : 1 }
}

const each = new Map<string, Times>()
const errors = new Map<string, number>()
const total = new Times()
let minute = new Times(), failed = 0, clashed = 0
const log = (line: string) => { if (process.env.LOAD_LOG) appendFileSync(process.env.LOAD_LOG, `${new Date().toISOString()} ${line}\n`) }
/** 要改或要看的那一筆剛好被別人刪掉，tabloom 照實說明；這不算錯誤，但會另外列出次數。 */
const isClash = (e: Error) => e instanceof Failed && e.status === 404 && /已經(被刪除|不存在)/.test(e.message)
const fail = (name: string, e: Error) => {
  if (isClash(e)) clashed++
  else failed++
  const key = `${isClash(e) ? '（撞到別人）' : ''}${name}：${e.message}${e.cause ? `（${(e.cause as Error).message}）` : ''}`.slice(0, 250)
  log(`錯誤 ${key}`)
  if (errors.size < 100 || errors.has(key)) errors.set(key, (errors.get(key) ?? 0) + 1)
}
async function measure(name: string, slow: boolean | undefined, run: () => Promise<unknown>) {
  const start = performance.now()
  try {
    await run()
  } catch (e) {
    fail(name, e as Error)
  }
  const ms = performance.now() - start
  if (!each.has(name)) each.set(name, new Times())
  each.get(name)!.add(ms)
  if (!slow) { total.add(ms); minute.add(ms) }
}

// 同時登入很多人時，密碼的計算會排隊；這裡量的是登入之後的使用。
const people: Person[] = []
for (let i = 0; i < PEOPLE; i++) people.push(await open(await new Browser().login(email(i)), i))

const end = Date.now() + seconds * 1000
const report = setInterval(() => {
  log(`操作 ${minute.count} 次，1 秒內 ${(minute.within * 100).toFixed(1)}%，95% 在 ${Math.round(minute.at(0.95))} ms 內，最久 ${Math.round(minute.max)} ms，累計錯誤 ${failed}、撞到別人 ${clashed}`)
  minute = new Times()
}, 60_000)

// 畫面開著時一直問有沒有改過、同事在哪一格，順便說自己在哪一格；改過就重新讀一頁。和 web/src/notify/fresh.ts 相同。
const EVERY = Number(process.env.LOAD_EVERY ?? 1500)
/** 每個人實際隔多久看一次；同事改的最晚這麼久才出現。 */
const arrived = new Times()
const together = (p: Person, i: number) => {
  const row = p.rows[i % p.rows.length]
  return p.browser.send('POST', `/databases/${p.db}/fresh`, { tables: ['設備'], here: { tab: `t${i}`, table: '設備', ...(p.editor && row && { row: row.id, field: '備註', editing: i % 2 === 0 }) } })
}
let looking = true
const watching = people.map(async (p, i) => {
  await sleep(Math.random() * EVERY)
  let was = ''
  while (looking) {
    const start = performance.now()
    await measure('看有沒有新內容', false, async () => {
      const { data } = await together(p, i)
      const before = was
      was = data
      if (before && before !== data) await measure('同事改了就更新', false, () => p.browser.send('POST', `/databases/${p.db}/tables/${encodeURIComponent('設備')}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }))
    })
    const took = performance.now() - start
    await sleep(Math.max(EVERY, Math.min(10_000, 5 * took)))
    arrived.add(performance.now() - start)
  }
})

await Promise.all(people.map(async (p) => {
  const actions = Object.entries(ACTIONS).filter(([, a]) => p.editor || !a.edits)
  const weights = actions.reduce((n, [, a]) => n + a.weight, 0)
  await sleep(Math.random() * pause)
  while (Date.now() < end) {
    let at = Math.random() * weights
    const [name, action] = actions.find(([, a]) => (at -= a.weight) < 0)!
    await measure(name, action.slow, () => action.run(p))
    await sleep(pause * (0.5 + Math.random()))
  }
}))
clearInterval(report)
looking = false
await Promise.all(watching)

console.log(`每個人隔多久看一次：中位數 ${Math.round(arrived.at(0.5))} ms，95% 在 ${Math.round(arrived.at(0.95))} ms 內`)
console.log('操作　　　　　　　次數   中位數   95%   最久（ms）')
for (const [name, t] of [...each].sort((a, b) => b[1].at(0.95) - a[1].at(0.95))) {
  console.log(`${name.padEnd(8, '　')}${String(t.count).padStart(6)}${[t.at(0.5), t.at(0.95), t.max].map((n) => String(Math.round(n)).padStart(8)).join('')}`)
}
for (const [e, n] of errors) console.log(`${n} 次：${e}`)

// 兩個人可能改到同一格，也可能改到別人後來刪掉的，所以只核對沒有別人動過的。
let lost = 0, checked = 0
for (const p of people) {
  for (const [id, values] of p.wrote) {
    if (people.some((o) => o.removed.has(id))) continue
    for (const [field, value] of Object.entries(values)) {
      if (people.some((o) => o !== p && o.wrote.get(id)?.[field] !== undefined)) continue
      const { rows: [row] } = await p.browser.send('POST', `/databases/${p.db}/tables/${encodeURIComponent('設備')}/query`, { match: 'all', filters: [{ field: 'id', op: 'is', value: id }], sorts: [], search: '', limit: 1, offset: 0 })
      checked++
      if (row?.values[field] !== value) { lost++; if (lost <= 5) console.log(`不見了：${id} 的 ${field} 應該是 ${value}，現在是 ${row?.values[field]}`) }
    }
  }
}
const passed = total.within >= 0.95 && !failed && !lost
console.log(`${PEOPLE} 人 ${seconds} 秒：${total.count} 次操作，1 秒內 ${(total.within * 100).toFixed(1)}%，中位數 ${Math.round(total.at(0.5))} ms，95% 在 ${Math.round(total.at(0.95))} ms 內，錯誤 ${failed}，撞到別人 ${clashed}，核對修改 ${checked} 格、不見 ${lost}。${passed ? '達標' : '沒達標'}`)
process.exit(passed ? 0 : 1)
