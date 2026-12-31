import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { serverFiles } from './serverCode.ts'

test('API 寫在各功能的資料夾，不放回 app.ts', () => {
  const at = serverFiles().filter((f) => /\bapp\.(get|post|put|patch|delete)\b/.test(f.code)).map((f) => f.file)
  expect(at.length).toBeGreaterThan(30)
  expect(at.filter((f) => !/^\w+\/\w+Routes\.ts$/.test(f))).toEqual(['app.ts'])
  // 只有版本與網頁本身，和功能無關。
  const own = serverFiles().find((f) => f.file === 'app.ts')!.code
  expect([...own.matchAll(/\bapp\.(?:get|post|put|patch|delete)\b[^']*'([^']+)'/g)].map((m) => m[1])).toEqual(['/api/version', '/'])
})

test('新檔案放進資料夾，不放最外層', () => {
  expect(serverFiles().map((f) => f.file).filter((f) => !f.includes('/'))).toEqual(['app.ts', 'budget.ts', 'config.ts', 'context.ts', 'db.ts', 'editing.ts', 'errors.ts', 'formats.ts', 'index.ts', 'secrets.ts', 'seed.ts', 'settings.ts', 'site.ts'])
})

const root = new URL('../', import.meta.url), docs = ['CLAUDE.md', 'README.md', ...readdirSync(new URL('docs/', root), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)]

test('交接只有一頁，做法寫在各功能的說明', () => {
  expect(readFileSync(new URL('docs/handoff.md', root), 'utf8').length, '做法寫進 docs/notes/<功能>.md').toBeLessThan(8000)
  const notes = docs.filter((f) => f.startsWith('docs/notes/')).map((f) => f.slice(11, -3)).filter((f) => f !== 'base')
  expect(notes.toSorted()).toEqual(readdirSync(new URL('web/src/', root), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).toSorted())
})

test('文件之間的連結都打得開', () => {
  const broken = docs.flatMap((f) => [...readFileSync(new URL(f, root), 'utf8').matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)].filter((m) => !existsSync(new URL(m[1]!, new URL(f, root)))).map((m) => `${f} ${m[1]}`))
  expect(broken).toEqual([])
})
