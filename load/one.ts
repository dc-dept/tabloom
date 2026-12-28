/** 一個人依序做每一種操作，看各要多久：node load/one.ts [第幾位同事] */
import { Browser, email } from './world.ts'
import { ACTIONS, open } from './person.ts'

const who = Number(process.argv[2] ?? 0)
const me = await open(await new Browser().login(email(who)), who)
for (const [name, { run, edits }] of Object.entries(ACTIONS)) {
  if (edits && !me.editor) continue
  const times: number[] = []
  let problem = ''
  for (let i = 0; i < 3; i++) {
    const t = performance.now()
    await run(me).catch((e: Error) => { problem = e.message })
    times.push(performance.now() - t)
  }
  console.log(`${name.padEnd(14, '　')} ${times.map((t) => String(Math.round(t)).padStart(6)).join('')} ms  ${problem}`)
}
