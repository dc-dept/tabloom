import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'

// 自動檢查把測試分給好幾台機器同時跑：node test/split.ts paths 1/2 5432 5433
// 是兩台中的第一台，每個連接埠各有一台 PostgreSQL，各跑一份。檔案從資料夾讀出來，所以新的測試一定會分到其中一份；
// 秒數只用來分得平均，不準也不會漏掉，差很多時再照檢查紀錄更新。

type Dir = 'test' | 'ux'
/** paths 是 ux 裡最久的那個檔案；它兩份一起跑也穩，其他的畫面測試在忙的機器上會等不到，要自己一台。 */
export type Suite = Dir | 'paths'
const dirOf = (suite: Suite): Dir => (suite === 'paths' ? 'ux' : suite)
export interface Unit { file: string; /** 太久的檔案依測試分成幾份，例如 2/6（ux/part.ts）。 */ part?: string; seconds: number }

/** 自動檢查的時間，只寫比較久的。 */
const TIMES: Record<Dir, { other: number; files: Record<string, number> }> = {
  test: { other: 6, files: { leaks: 4550, askBank: 630, api: 302, templates: 114, playground: 106, assistant: 90, columns: 52, data: 45, org: 44, automate: 40, ask: 40, across: 38, practice: 37, sharing: 36, originals: 36, gates: 34, measureScore: 28, recover: 27, platform: 27, wide: 26, relocate: 25 } },
  ux: { other: 12, files: { paths: 2300, tour: 497, practice: 473, shows: 247, people: 174, guides: 98, entry: 90, fresh: 57, together: 48, talk: 43, 'wait-lines': 39, life: 38, pictures: 35, 'care-more': 32, similar: 31, steady: 31, keyboard: 30, 'new-version': 30, editable: 29, sweep: 26, sprout: 26, hosted: 25, closing: 23 } },
}
/** 一個檔案就超過一份的，分成幾份；檔案裡要 import ux/part.ts，而且每個測試都能單獨跑。 */
export const SPLIT: Record<Dir, Record<string, number>> = { test: { leaks: 6 }, ux: { paths: 4 } }
/** 要另外準備環境的，在 check.yml 的 looks 那一台跑。 */
export const ELSEWHERE: Record<Dir, string[]> = { test: [], ux: ['looks', 'sign-in'] }

/** 會讀說明文件的測試；只改文件的 PR 只跑這些，不需要資料庫。 */
export const DOCS = ['acceptance', 'contractDoc', 'layout']

/** vitest 用名稱的結尾找檔案，寫 layout 也會找到 relayout，所以要另外排除。 */
export const alike = (dir: Dir, files: string[]) =>
  testFiles(dir).filter((f) => !files.includes(`${dir}/${f}.test.ts`) && files.some((x) => f.endsWith(x.slice(dir.length + 1, -8)))).flatMap((f) => ['--exclude', `**/${f}.test.ts`])

/** 久的先放，每次放進目前最少的那一份。 */
export function share<T>(items: T[], parts: number, seconds: (item: T) => number): T[][] {
  const bins = Array.from({ length: parts }, () => ({ total: 0, items: [] as T[] }))
  for (const item of items.toSorted((a, b) => seconds(b) - seconds(a))) {
    const least = bins.reduce((a, b) => (b.total < a.total ? b : a))
    least.items.push(item)
    least.total += seconds(item)
  }
  return bins.map((b) => b.items)
}

export const testFiles = (dir: Dir) => readdirSync(new URL(`../${dir}/`, import.meta.url), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.test.ts')).map((f) => f.slice(0, -8)).toSorted()

export function plan(suite: Suite, parts: number): Unit[][] {
  const dir = dirOf(suite), { other, files } = TIMES[dir]
  const units = testFiles(dir).filter((name) => !ELSEWHERE[dir].includes(name) && (dir !== 'ux' || (name === 'paths') === (suite === 'paths'))).flatMap((name): Unit[] => {
    const file = `${dir}/${name}.test.ts`, seconds = files[name] ?? other, n = SPLIT[dir][name]
    return n ? Array.from({ length: n }, (_, i) => ({ file, part: `${i + 1}/${n}`, seconds: seconds / n })) : [{ file, seconds }]
  })
  return share(units, parts, (u) => u.seconds)
}

/** 第 machine 台要跑的幾份；最久的幾份分散在不同台。 */
export const forMachine = (suite: Suite, machine: number, machines: number, each: number) =>
  plan(suite, machines * each).filter((_, i) => i % machines === machine - 1)

const run = (dir: Dir, files: string[], port: string, part?: string) => new Promise<boolean>((done) => {
  const database = `postgres://tabloom:tabloom@localhost:${port}/tabloom_${dir}`
  const child = spawn('npm', ['run', dir, '--', ...files, ...alike(dir, files)], { env: { ...process.env, [dir === 'ux' ? 'UX_DATABASE_URL' : 'TEST_DATABASE_URL']: database, TEST_PART: part ?? '1/1' } })
  const said: Buffer[] = [], begun = Date.now()
  for (const out of [child.stdout, child.stderr]) out.on('data', (b: Buffer) => said.push(b))
  child.on('close', (code) => {
    // 跑完才一起印，幾份的內容才不會混在一起。
    process.stdout.write(Buffer.concat([...said, Buffer.from(`\n=== ${code === 0 ? '通過' : '失敗'}：${part ? `${files[0]} 的 ${part}` : `${files.length} 個檔案`}，${Math.round((Date.now() - begun) / 1000)} 秒\n\n`)]))
    done(code === 0)
  })
})

if (import.meta.main && process.argv[2] === 'docs') {
  process.exitCode = await run('test', DOCS.map((f) => `test/${f}.test.ts`), '5432') ? 0 : 1
} else if (import.meta.main) {
  const [suite, which, ...ports] = process.argv.slice(2), [machine, machines] = (which ?? '').split('/').map(Number)
  if ((suite !== 'test' && suite !== 'ux' && suite !== 'paths') || !machine || !machines || machine > machines || !ports.length) throw new Error('用法：node test/split.ts test|ux|paths 第幾台/共幾台 連接埠…，或 node test/split.ts docs')
  const results = await Promise.all(forMachine(suite, machine, machines, ports.length).map(async (units, i) => {
    let ok = true
    for (const u of units.filter((x) => x.part)) ok = await run(dirOf(suite), [u.file], ports[i]!, u.part) && ok
    const whole = units.filter((x) => !x.part).map((x) => x.file)
    if (whole.length) ok = await run(dirOf(suite), whole, ports[i]!) && ok
    return ok
  }))
  process.exitCode = results.every(Boolean) ? 0 : 1
}
