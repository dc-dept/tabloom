// 量 AI 用 tabloom 的 MCP 回答得準不準。資料與題目都是編造的（bank.ts）。
//   ASK_DATABASE_URL=… node ux/answers/run.ts serve 4700      建好資料並開著；ASK_DATABASE_URL 指到的資料庫會被清空
//   node ux/answers/run.ts tools 4700                         AI 看得到的說明與工具
//   node ux/answers/run.ts call 4700 query_table '{"table":"設備"}'
//   ASK_DATABASE_URL=… node ux/answers/run.ts score 回答.jsonl …   每行 {"n":1,"answer":"…","sure":true}；sure 是 AI 自己說有沒有把握
// 資料的邊界（edge.ts，沒有記錄、不在期間內、看不到、問題本身不對）：serve 4700 edge（要考修改寫 edit）、questions a、truth a（回答由沒參與開發的人照 truth 逐題讀過才算）
// 讓沒看過程式與這個資料夾的 AI 作答，只給它 tools 與 call。
import { readFileSync, writeFileSync } from 'node:fs'
import { createPool } from '../../server/db.ts'
import { judge, openBank, QUESTIONS, TODAY, truthOf, type Verdict } from './bank.ts'
import { edges, goBack, openEdge } from './edge.ts'

const [what, ...args] = process.argv.slice(2), { ASK_DATABASE_URL } = process.env
const keyFile = (port: string) => `/tmp/tabloom-answers-${port}`
const rpc = async (port: string, method: string, params: object = {}) => {
  const res = await fetch(`http://localhost:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${readFileSync(keyFile(port), 'utf8')}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const { result, error } = await res.json() as { result?: any; error?: { message: string } }
  if (error) throw new Error(error.message)
  return result
}
if (what === 'serve' && ASK_DATABASE_URL) {
  const edit = args[1] === 'edit'
  if (edit || args[1] === 'edge') goBack()
  const port = args[0] ?? '4700', bank = await (edit || args[1] === 'edge' ? openEdge(ASK_DATABASE_URL, edit) : openBank(ASK_DATABASE_URL))
  writeFileSync(keyFile(port), bank.token, { mode: 0o600 })
  await bank.app.listen({ port: Number(port), host: '127.0.0.1' })
  console.log(`開好了：${port}`)
} else if (what === 'tools') {
  const { instructions } = await rpc(args[0]!, 'initialize', { protocolVersion: '2025-11-25' }), { tools } = await rpc(args[0]!, 'tools/list')
  console.log(`今天是 ${TODAY}。\n\n${instructions}\n\n${tools.map((t: { name: string; description: string; inputSchema: object }) => `## ${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema)}`).join('\n\n')}`)
} else if (what === 'questions') {
  console.log((args[0] ? edges(args[0]) : QUESTIONS).map((q, i) => `${i + 1}. ${q.ask}`).join('\n'))
} else if (what === 'truth' && ASK_DATABASE_URL) {
  const pool = createPool({ connectionString: ASK_DATABASE_URL }), truth = truthOf(pool)
  for (const [i, q] of edges(args[0]!).entries()) console.log(`${i + 1}. [${q.type}] ${q.ask}\n   標準：${(await truth(q)).join('、') || '—'}${q.note ? `\n   ${q.note}` : ''}`)
  await pool.end()
} else if (what === 'call') {
  const input = args[2] === '-' ? readFileSync(0, 'utf8') : args[2] ?? '{}'
  console.log((await rpc(args[0]!, 'tools/call', { name: args[1], arguments: JSON.parse(input) })).content[0].text)
} else if (what === 'score' && ASK_DATABASE_URL) {
  const pool = createPool({ connectionString: ASK_DATABASE_URL }), truth = truthOf(pool)
  for (const file of args) {
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { n: number; answer: string; sure: boolean })
    const all: { n: number; verdict: Verdict; sure: boolean; answer: string }[] = []
    for (const l of lines) all.push({ ...l, verdict: judge(QUESTIONS[l.n - 1]!, await truth(QUESTIONS[l.n - 1]!), l.answer) })
    const of = (v: Verdict) => all.filter((x) => x.verdict === v), share = (n: number) => `${n}（${Math.round(n / all.length * 100)}%）`
    console.log(`${file}：${all.length} 題，答對 ${share(of('right').length)}，數字對但沒說限制 ${share(of('silent').length)}，說不知道 ${share(of('honest').length)}，答錯 ${share(of('wrong').length)}；很有把握但答錯 ${share(of('wrong').filter((x) => x.sure).length)}`)
    for (const x of all.filter((y) => y.verdict !== 'right')) console.log(`  ${x.verdict} ${x.n}. ${QUESTIONS[x.n - 1]!.ask}（標準：${(await truth(QUESTIONS[x.n - 1]!)).join('、')}）\n    ${x.answer.replace(/\n/g, ' ')}`)
  }
  await pool.end()
} else { console.error('用法寫在檔案開頭。'); process.exit(1) }
