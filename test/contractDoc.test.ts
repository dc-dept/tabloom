import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// 介面約定的文件和範例要一致；只改文件的 PR 也會跑，所以不用資料庫。實際呼叫來比的在 contract.test.ts。
const text = readFileSync(new URL('../docs/contract.md', import.meta.url), 'utf8')
const DIR = new URL('../contract/v1/', import.meta.url)
const examples = readdirSync(DIR).map((f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as { about: string; status: number })

test('約定寫的每一種狀態碼都有範例', () => {
  const listed = [...text.matchAll(/^\| (\d{3}|5xx|其他 4xx) \|/gm)].map((m) => m[1]!)
  expect(listed.length).toBeGreaterThan(6)
  const row = (status: number) => (status >= 500 ? '5xx' : listed.includes(String(status)) ? String(status) : '其他 4xx')
  expect([...new Set(examples.filter((e) => e.status >= 400).map((e) => row(e.status)))].toSorted()).toEqual(listed.toSorted())
})

test('每個範例都說明是什麼情況；連結的格式改了，contract.test.ts 也要一起改', () => {
  expect(examples.filter((e) => !e.about)).toEqual([])
  expect(text).toContain('<tabloom 的首頁>#<資料庫編號>/<表名>?row=<編號>')
})
