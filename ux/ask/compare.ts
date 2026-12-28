// 用同一批題目比較 AI 模型與內建規則的成績：
//   AI_URL=… AI_MODEL=… AI_KEY=… ASK_DATABASE_URL=… node ux/ask/compare.ts round21 [--per-minute 40] [--limit 300] [--out compare.jsonl]
// ASK_DATABASE_URL 指到的資料庫會被清空，只能用專門的空資料庫。題目與資料都是編造的。
// 每答完一題就存檔，中斷後用同樣的指令會接著做；次數用完（429）時會等一下再試，試太多次就先停。
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import type { Answer } from '../../shared/types.ts'
import { batches, openBank, questions } from './bank.ts'
import { brief, judge, type Verdict } from './score.ts'

const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { 'per-minute': { type: 'string', default: '40' }, limit: { type: 'string', default: '1000' }, out: { type: 'string', default: 'compare.jsonl' } } })
const { AI_URL, AI_MODEL, AI_KEY, AI_TIMEOUT, ASK_DATABASE_URL } = process.env
if (!AI_URL || !AI_MODEL || !ASK_DATABASE_URL) { console.error('請設定 AI_URL、AI_MODEL 與 ASK_DATABASE_URL（專門用來比較的空資料庫，內容會被清空）。'); process.exit(1) }

interface Line { model: string; ask: string; file: string; ai: Verdict; rules: Verdict; same: boolean; ms: number; aiSays: string; rulesSay: string }
const lines: Line[] = existsSync(args.out) ? readFileSync(args.out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Line).filter((l) => l.model === AI_MODEL) : []
const done = new Set(lines.map((l) => `${l.file}/${l.ask}`))
const todo = batches().filter((f) => positionals.length === 0 || positionals.some((p) => f.startsWith(`${p}-`) || f === p)).flatMap((file) => questions(file).map((q) => ({ file, q })))
const picked = new Set(todo.map(({ file, q }) => `${file}/${q.ask}`))
const left = todo.filter(({ file, q }) => !done.has(`${file}/${q.ask}`)).slice(0, Number(args.limit))
console.log(`共 ${todo.length} 題，之前做完 ${todo.length - todo.filter(({ file, q }) => !done.has(`${file}/${q.ask}`)).length} 題，這次做 ${left.length} 題。`)

let failure: unknown = null
const timeout = Number(AI_TIMEOUT || 60) * 1000
const bank = await openBank(ASK_DATABASE_URL, { url: AI_URL, model: AI_MODEL, key: AI_KEY, timeout, onError: (e) => { failure = e } })
const wait = (ms: number) => new Promise((ok) => { setTimeout(ok, ms) })
const gap = 60_000 / Number(args['per-minute'])
/** 兩邊給的答案是不是一樣；一樣時多半可以相信。 */
const shape = (a: Answer) => JSON.stringify([a.table, a.total, a.rows.map((r) => r.id).sort(), a.value, a.groups?.map((g) => [g.label, g.value]), a.sides?.items.map((s) => s.value)])

let failed = 0
for (const { file, q } of left) {
  let a: Answer | null = null, ms = 0
  for (let tries = 0; tries < 4 && !a; tries++) {
    failure = null
    const start = Date.now()
    const got = await bank.ask(q.ask).catch((e: Error) => { failure = e; return null })
    ms = Date.now() - start
    if (got?.by === 'ai') a = got
    const { status, retryAfter } = (failure ?? {}) as { status?: number; retryAfter?: number }
    if (status === 401 || status === 403) { console.error(`模型不接受這把金鑰或這個模型（${(failure as Error).message}），先停下來。`); process.exit(1) }
    // 沒有成功的那次也佔一次額度，所以一樣要等。
    await wait(a ? Math.max(0, gap - ms) : status === 429 ? Math.min(retryAfter ?? 60, 300) * 1000 : gap * 2 ** tries)
  }
  if (!a) {
    console.error(`沒有回應可用的內容（${(failure as Error | null)?.message ?? '不明原因'}），這題先跳過，下次再做。`)
    if (++failed >= 5) { console.error('連續 5 題都失敗，先停下來；做完的已經存檔。'); break }
    continue
  }
  failed = 0
  const plain = await bank.plain(q.ask)
  const line: Line = { model: AI_MODEL, ask: q.ask, file, ai: await judge(q, a, bank.sql), rules: await judge(q, plain, bank.sql), same: shape(a) === shape(plain), ms, aiSays: brief(a), rulesSay: brief(plain) }
  lines.push(line)
  appendFileSync(args.out, `${JSON.stringify(line)}\n`)
}
await bank.close()

const all = lines.filter((l) => picked.has(`${l.file}/${l.ask}`))
const NAMES: [Verdict, string][] = [['right', '答對'], ['noted', '結果對但多說了沒看懂'], ['asked', '反問'], ['honest', '老實說不知道'], ['wrong', '自信地答錯']]
const table = (who: 'ai' | 'rules', of: Line[]) => NAMES.map(([v, name]) => { const n = of.filter((l) => l[who] === v).length; return `${name} ${n}（${(n / (of.length || 1) * 100).toFixed(1)}%）` }).join('，')
const times = all.map((l) => l.ms).sort((a, b) => a - b)
console.log(`\n做完 ${all.length} 題
模型：${table('ai', all)}
規則：${table('rules', all)}
兩邊答案相同的 ${all.filter((l) => l.same).length} 題裡，模型自信地答錯 ${all.filter((l) => l.same && l.ai === 'wrong').length} 題；不同的 ${all.filter((l) => !l.same).length} 題裡，模型答對 ${all.filter((l) => !l.same && l.ai === 'right').length}、規則答對 ${all.filter((l) => !l.same && l.rules === 'right').length}
每題等待：一半在 ${((times[Math.floor(times.length / 2)] ?? 0) / 1000).toFixed(1)} 秒內，95% 在 ${((times[Math.floor(times.length * 0.95)] ?? 0) / 1000).toFixed(1)} 秒內`)
for (const l of all.filter((x) => x.ai === 'wrong')) console.log(`✕ 模型 ${l.ask}\n    ${l.aiSays}`)
