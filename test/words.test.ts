import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

/** 說明的一句話最多幾個字。再長就沒有人會讀，改用數字、標籤、範例，或拆成按「ⓘ」才看的第二句。 */
const LONGEST = 36

test(`畫面上的說明，一句話不超過 ${LONGEST} 個字`, () => {
  const dir = new URL('../web/src/', import.meta.url), long: string[] = []
  for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))) {
    const source = readFileSync(new URL(file, dir), 'utf8')
    for (const m of source.matchAll(/<(p|span|div|Hint|Brief)( className="(?:hint|notice|banner|tip|empty)[^"]*")?[^>]*>/g)) {
      if (!m[2] && !['Hint', 'Brief'].includes(m[1]!)) continue
      const start = m.index + m[0].length, body = source.slice(start, source.indexOf(`</${m[1]}>`, start)).replace(/<[^>]*>/g, ' ')
      for (const part of body.split(/[。？！'`{}\n]/)) {
        const count = part.match(/[\u4e00-\u9fff，、；：「」]/g)?.length ?? 0
        if (count > LONGEST) long.push(`${file}:${source.slice(0, m.index).split('\n').length} ${count} 字：${part.trim()}`)
      }
    }
  }
  expect(long).toEqual([])
})
