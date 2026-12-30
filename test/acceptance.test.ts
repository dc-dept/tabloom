import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const read = (name: string) => readFileSync(new URL(`../docs/${name}.md`, import.meta.url), 'utf8')
const rows = (text: string) => text.split('\n').filter((l) => l.startsWith('| ')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))

test('已經可以用的每一項功能，驗收清單裡都有', () => {
  const list = read('acceptance'), items = rows(list).filter((r) => /^[A-Z]\d\d$/.test(r[0]!))
  const roadmap = read('roadmap'), start = roadmap.indexOf('## 已經可以用')
  const features = rows(roadmap.slice(start, roadmap.indexOf('\n## ', start + 1))).map((r) => r[0]!).filter((n) => n !== '功能' && !n.startsWith('---'))
  expect(features.length).toBeGreaterThan(100)
  expect(features.filter((name) => !items.some((r) => r[1] === name)), '這些功能還沒寫怎麼驗收').toEqual([])
  const ids = items.map((r) => r[0])
  expect(ids.filter((id, i) => ids.indexOf(id) !== i), '編號重複').toEqual([])
  expect(items.filter((r) => r.length !== 5 || r.some((c) => !c)), '每一格都要填').toEqual([])
})
