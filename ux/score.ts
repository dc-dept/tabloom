// 統計盲測成績：node ux/score.ts <成績檔.jsonl>…
// 同一個任務有好幾次時，每一次都算。標準寫在 docs/loop.md 的「好用的指標」。
import { readFileSync } from 'node:fs'
import { BIG } from './big.ts'
import { EDITING } from './editing.ts'
import { HARDER } from './harder.ts'
import { MESSY } from './messy.ts'
import { SCENARIOS } from './scenarios.ts'
import { TASKS as SHORT } from './tasks.ts'

const TASKS = [...SHORT, ...SCENARIOS, ...HARDER, ...MESSY, ...EDITING, ...BIG]

interface Entry { task: string; 完成?: boolean; 自認完成?: boolean; 原因?: string | null; 步數?: number; 好用?: number; 走錯?: number; 卡住?: string }

const entries = process.argv.slice(2).flatMap((f) => readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry))
// done 之後接著 rate，合併成同一次。
const runs: Entry[] = []
for (const e of entries) {
  if (e.完成 !== undefined) runs.push({ ...e })
  else Object.assign(runs.findLast((r) => r.task === e.task) ?? {}, e)
}
const median = (list: number[]) => { const s = list.toSorted((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : NaN }
const percent = (n: number, of: number) => `${Math.round((n / of) * 100)}%（${n}/${of}）`
const done = runs.filter((r) => r.完成), rated = runs.filter((r) => r.好用 !== undefined)
const ratio = (r: Entry) => r.步數! / (TASKS.find((t) => t.id === r.task)?.limit ?? NaN)

for (const r of runs) {
  console.log(`${r.完成 ? '✓' : r.自認完成 ? '✗ 誤以為完成' : '✗'} ${r.task}：${r.步數} 步（預期 ${TASKS.find((t) => t.id === r.task)?.limit}），好用 ${r.好用 ?? '－'}，走錯 ${r.走錯 ?? '－'}${r.原因 ? `，${r.原因}` : ''}${r.卡住 ? `｜${r.卡住}` : ''}`)
}
console.log(`
| 指標 | 成績 |
| --- | --- |
| 做得到 | ${percent(done.length, runs.length)} |
| 誤以為完成 | ${runs.filter((r) => !r.完成 && r.自認完成).length} 次 |
| 一次走對 | ${percent(rated.filter((r) => r.完成 && r.走錯 === 0).length, rated.length)} |
| 步數是預期的幾倍（中位數） | ${median(done.map(ratio)).toFixed(2)} |
| 好用分數（1 到 5 的平均） | ${(rated.reduce((s, r) => s + r.好用!, 0) / rated.length).toFixed(2)} |`)
