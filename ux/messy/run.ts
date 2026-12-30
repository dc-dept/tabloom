// node ux/messy/run.ts [-v]：量一次讀對的比例。
import { cases } from './cases.ts'
import { read } from './read.ts'
import { input, score } from './score.ts'

const scores = []
for (const c of cases) {
  try {
    scores.push(score(c, await read(input(c))))
  } catch (e) {
    scores.push(score(c, { failed: String((e as Error).stack) }))
  }
}
for (const s of scores) if (!s.right) console.log(`✗ ${s.name}\n${[...s.why, ...(s.lost.length ? [`沒有說就不見了：${s.lost.join('、')}`] : [])].map((l) => `    ${l}`).join('\n')}`)
const right = scores.filter((s) => s.right).length
console.log(`${right}/${scores.length} 讀對（${(right / scores.length * 100).toFixed(1)}%），${scores.filter((s) => s.lost.length).length} 份有內容沒說就不見了`)
