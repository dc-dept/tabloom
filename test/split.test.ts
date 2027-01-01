import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { alike, DOCS, ELSEWHERE, forMachine, plan, share, SPLIT, testFiles } from './split.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const check = read('.github/workflows/check.yml')

test('自動檢查分給幾台跑，合起來每個測試檔正好一次', () => {
  const planned = { test: [] as string[], ux: [] as string[] }
  for (const suite of ['test', 'ux', 'paths'] as const) {
    // 照 check.yml 實際寫的台數與連接埠。
    const [, machines, ports] = new RegExp(`split\\.ts ${suite} \\$\\{\\{ matrix\\.machine \\}\\}/(\\d+)((?: \\d+)+)`).exec(check)!
    const each = ports!.trim().split(' ').length
    expect(check).toContain(`machine: [${Array.from({ length: Number(machines) }, (_, i) => i + 1).join(', ')}]`)
    const run = Array.from({ length: Number(machines) }, (_, i) => forMachine(suite, i + 1, Number(machines), each)).flat(2).map((u) => `${u.file} ${u.part ?? ''}`.trim())
    planned[suite === 'paths' ? 'ux' : suite].push(...run)
    expect(plan(suite, Number(machines) * each).every((units) => units.length)).toBe(true)
  }
  for (const dir of ['test', 'ux'] as const) {
    const all = testFiles(dir).filter((f) => !ELSEWHERE[dir].includes(f)).flatMap((f) => {
      const n = SPLIT[dir][f]
      return n ? Array.from({ length: n }, (_, i) => `${dir}/${f}.test.ts ${i + 1}/${n}`) : [`${dir}/${f}.test.ts`]
    })
    expect(planned[dir].toSorted()).toEqual(all.toSorted())
    for (const f of Object.keys(SPLIT[dir])) expect(read(`${dir}/${f}.test.ts`), '分成幾份的檔案要 import ux/part.ts').toMatch(/^import '.*\/part\.ts'/)
    for (const f of ELSEWHERE[dir]) expect(check, `${f} 另外跑`).toMatch(new RegExp(`npm run ${dir} -- .*${dir}/${f}\\.test\\.ts`))
  }
})

test('一個檔案裡的測試分成幾份，不漏也不重複', () => {
  const names = Array.from({ length: 37 }, (_, i) => i)
  for (const n of [1, 4, 6]) expect(share(names, n, (i) => (i % 5 ? 1 : 30)).flat().toSorted((a, b) => a - b)).toEqual(names)
})

test('只改文件的 PR，會讀文件的測試都有跑', () => {
  const readers = (dir: 'test' | 'ux') => testFiles(dir).filter((f) => `${dir}/${f}` !== 'test/split' && /\.\.\/docs\/|new URL\('docs\/|README\.md'|CLAUDE\.md'/.test(read(`${dir}/${f}.test.ts`)))
  expect(readers('test')).toEqual(DOCS)
  expect(readers('ux')).toEqual([])
  expect(check).toContain('node test/split.ts docs')
})

test('名稱結尾一樣的檔案不會一起跑', () => {
  expect(alike('test', ['test/layout.test.ts'])).toEqual(['--exclude', '**/relayout.test.ts'])
  expect(alike('test', ['test/layout.test.ts', 'test/relayout.test.ts'])).toEqual([])
})
