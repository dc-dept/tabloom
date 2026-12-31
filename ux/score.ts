// 統計盲測成績：node ux/score.ts <成績檔.jsonl>…
// 同一個任務有好幾次時，每一次都算。標準寫在 docs/loop.md 的「好用的指標」。
import { readFileSync } from 'node:fs'
import { BIG } from './big.ts'
import { EDITING } from './editing.ts'
import { HARDER } from './harder.ts'
import { KEEPER } from './keeper.ts'
import { MESSY } from './messy.ts'
import { isOften } from './often.ts'
import { ROLES } from './roles.ts'
import { SCENARIOS } from './scenarios.ts'
import { TASKS as SHORT } from './tasks.ts'

const TASKS = [...SHORT, ...SCENARIOS, ...HARDER, ...MESSY, ...EDITING, ...BIG, ...ROLES, ...KEEPER]

interface Entry { task: string; 完成?: boolean; 自認完成?: boolean; 原因?: string | null; 步數?: number; 好用?: number; 走錯?: number; 卡住?: string; 手機?: boolean; 反應?: number[]; 字數?: number }

const entries = process.argv.slice(2).flatMap((f) => readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry))
// done 之後接著 rate，合併成同一次。
const runs: Entry[] = []
for (const e of entries) {
  if (e.完成 !== undefined) runs.push({ ...e })
  else Object.assign(runs.findLast((r) => r.task === e.task) ?? {}, e)
}
const median = (list: number[]) => { const s = list.toSorted((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : NaN }
const percent = (n: number, of: number) => `${Math.round((n / of) * 100)}%（${n}/${of}）`
const ratio = (r: Entry) => r.步數! / (TASKS.find((t) => t.id === r.task)?.limit ?? NaN)

// 試用者是 AI，操作的時間和人不同。照新手的速度換算：每一步看畫面、想、按下去 6 秒，打字一個字 0.7 秒。
const human = (r: Entry) => r.步數! * 6 + (r.字數 ?? 0) * 0.7

for (const r of runs) {
  console.log(`${r.完成 ? '✓' : r.自認完成 ? '✗ 誤以為完成' : '✗'} ${r.task}${r.手機 ? '（手機）' : ''}：${r.步數} 步（預期 ${TASKS.find((t) => t.id === r.task)?.limit}），好用 ${r.好用 ?? '－'}，走錯 ${r.走錯 ?? '－'}，新手約 ${Math.round(human(r))} 秒${r.原因 ? `，${r.原因}` : ''}${r.卡住 ? `｜${r.卡住}` : ''}`)
}
const share = (list: number[], ok: (n: number) => boolean) => (list.length ? percent(list.filter(ok).length, list.length) : '－')
/** 手機畫面小，常做的事訂 4.0、80%；少做的事做得到就好，不看分數。 */
function table(title: string, runs: Entry[], [right, easy]: [string, string] = ['90% 以上', '4.5 以上']) {
  if (!runs.length) return
  const done = runs.filter((r) => r.完成), rated = runs.filter((r) => r.好用 !== undefined), waits = runs.flatMap((r) => r.反應 ?? [])
  console.log(`
| ${title} | 成績 | 目標 |
| --- | --- | --- |
| 做得到 | ${percent(done.length, runs.length)} | 95% 以上 |
| 誤以為完成 | ${runs.filter((r) => !r.完成 && r.自認完成).length} 次 | 0 次 |
| 一次走對 | ${percent(rated.filter((r) => r.完成 && r.走錯 === 0).length, rated.length)} | ${right} |
| 步數是預期的幾倍（中位數） | ${median(done.map(ratio)).toFixed(2)} | 1.5 以下 |
| 1 秒內有反應 | ${share(waits, (n) => n <= 1000)} | 95% 以上 |
| 換算成新手的時間（中位數） | ${(median(done.map(human)) / 60).toFixed(1)} 分鐘 | 第一次建表 5 分鐘內 |
| 好用分數（1 到 5 的平均） | ${(rated.reduce((s, r) => s + r.好用!, 0) / rated.length).toFixed(2)} | ${easy} |`)
}
const phone = runs.filter((r) => r.手機), desk = runs.filter((r) => !r.手機)
table('電腦', desk)
table('手機常做的事', phone.filter((r) => isOften(r.task)), ['80% 以上', '4.0 以上'])
table('手機少做的事', phone.filter((r) => !isOften(r.task)), ['不計', '不計'])
