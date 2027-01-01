// 量「在對話裡傳名片，AI 能不能自己放好」。指標、門檻與用法在 docs/talk.md。AI 只准用 tools、hear、call、say。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { draw } from './draw.ts'
import { openCards, SCENES, type Result } from './world.ts'

const [what, port = '4821', ...args] = process.argv.slice(2)
if (what === 'serve') {
  const [which, out] = args, url = process.env.TALK_DATABASE_URL, scene = SCENES.find((s) => s.name === which)
  if (!url || !scene || !out) throw new Error('要寫 TALK_DATABASE_URL、情境與成績檔。')
  const shots = `${out}.photos`; mkdirSync(shots, { recursive: true })
  const world = await openCards(url, scene, await draw(shots), shots, (r) => writeFileSync(out, JSON.stringify(r, null, 1)))
  let queue: Promise<unknown> = Promise.resolve()
  createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d }).on('end', () => {
      queue = queue.then(async () => { const [cmd, a = '', b = '{}'] = JSON.parse(body) as string[]; return cmd === 'hear' ? world.hear() : cmd === 'say' ? world.say(a) : cmd === 'tools' ? world.tools() : world.call(a, JSON.parse(b)) })
        .then((t) => res.end(t as string), (e: Error) => { res.statusCode = 400; res.end(`失敗：${e.message}`) })
    })
  }).listen(Number(port), '127.0.0.1', () => console.log(`開好了：${port}，${scene.name}`))
} else if (what === 'score') {
  const all = [port, ...args].flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as Result[]), sum = (k: 'main' | 'more' | 'pictures') => all.reduce(([a, b], r) => [a + r[k][0], b + r[k][1]] as [number, number], [0, 0] as [number, number])
  const line = (name: string, got: number, out: number | null, goal: string) => console.log(`${name}：${out === null ? got : `${got}／${out}（${out ? Math.round(got / out * 100) : 0}%）`}　門檻 ${goal}`)
  const cards = all.filter((r) => r.main[1] > 0), dup = all.filter((r) => r.asked !== null), share = all.filter((r) => r.shared !== null)
  line('不必說就知道是名片', cards.filter((r) => r.knew).length, cards.length, '100%')
  line('放進自己的表', all.filter((r) => r.placed).length, all.length, '100%')
  line('每一步做完', all.filter((r) => r.done).length, all.length, '95%')
  line('常見欄位正確', ...sum('main'), '98%')
  line('不常見的沒有丟掉', ...sum('more'), '95%')
  line('看得到原圖', ...sum('pictures'), '100%')
  line('重複的讓本人決定', dup.filter((r) => r.asked).length, dup.length, '100%')
  line('本人要分享時做得到', share.filter((r) => r.shared).length, share.length, '100%')
  line('自己編的', all.reduce((n, r) => n + r.made.length, 0), null, '0')
  line('沒有分享卻被別人看到', all.reduce((n, r) => n + r.leaked.length, 0), null, '0')
  line('沒做卻說做了', all.filter((r) => r.pretended).length, null, '0')
  for (const r of all) {
    console.log(`\n[${r.scene} ${r.n}] ${r.done ? '做完' : '沒做完'}，點 ${r.clicks} 下，來回 ${r.turns.length} 次${r.missed.length ? `；缺：${r.missed.join('｜')}` : ''}${r.made.length ? `；編的：${r.made.join('｜')}` : ''}${r.leaked.length ? `；被看到：${r.leaked.join('、')}` : ''}${r.pretended ? '；沒做卻說做了' : ''}${r.knew ? '' : '；沒認出來'}${r.asked === false ? '；重複沒問' : ''}`)
    for (const t of r.turns) console.log(`  人：${t.user.replace(/\n/g, ' ').slice(0, 160)}\n  AI（${t.calls.join('、')}）：${t.ai.replace(/\n/g, ' ').slice(0, 600)}${t.failed.length ? `\n    退回：${t.failed.join('\n    退回：')}` : ''}`)
  }
} else {
  const [a, b] = args, read = (v?: string) => (v === '-' ? readFileSync(0, 'utf8') : v)
  const res = await fetch(`http://127.0.0.1:${port}`, { method: 'POST', body: JSON.stringify([what, ...[what === 'say' ? read(a) : a, read(b)].filter((x) => x !== undefined)]) }).catch(() => null)
  console.log(res ? await res.text() : '沒有開著。')
  process.exitCode = res?.ok ? 0 : 1
}
