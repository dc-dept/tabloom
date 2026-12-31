import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { accentsOf, contrast, GROUNDS, looksLikeAlarm, READABLE, THEMES } from '../shared/account/theme.ts'

test('不管挑哪個主色，字在每一種底色上都看得清楚', () => {
  const odd = ['#000000', '#ffffff', '#ffff00', '#00ff00', '#ff0000', '#0000ff', '#808080', '#fffffe', '#ffcc00']
  const grid = [0, 85, 170, 255].flatMap((r) => [0, 85, 170, 255].flatMap((g) => [0, 85, 170, 255].map((b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`)))
  for (const color of [...odd, ...grid, ...Object.values(THEMES).map((t) => t.color)]) {
    for (const [mode, { accent, on, soft }] of Object.entries(accentsOf(color))) {
      for (const under of [...GROUNDS[mode as 'light' | 'dark'], soft, on]) expect([color, mode, under, contrast(accent, under) >= READABLE]).toEqual([color, mode, under, true])
    }
  }
})

test('配好的主題色在淺色畫面不必再調；底色和樣式表寫的一樣', () => {
  for (const { color } of Object.values(THEMES)) expect(accentsOf(color).light.accent).toBe(color)
  const css = readFileSync(new URL('../web/src/style.css', import.meta.url), 'utf8')
  for (const [i, name] of ['bg', 'panel'].entries()) expect(css).toContain(`--${name}: light-dark(${GROUNDS.light[i]}, ${GROUNDS.dark[i]})`)
})

test('公司的主色和警示的紅色分不出來時要提醒', () => {
  expect(['#b42318', '#e60012', '#ff0000', '#c8102e'].map(looksLikeAlarm)).toEqual([true, true, true, true])
  expect(['#0f766e', '#f58220', '#ffcc00', '#9b2f7f', '#333333', '#ffffff'].map(looksLikeAlarm)).toEqual([false, false, false, false, false, false])
})
