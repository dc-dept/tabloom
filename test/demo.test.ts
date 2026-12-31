import { expect, test } from 'vitest'
import { STORY, STORY_VIEWS } from '../server/learn/demoStory.ts'

// 示範資料對得起來才能拿給人看；放不放得進去由 playground.test.ts 測。
const table = (name: string) => STORY.find((t) => t.name === name)!
const at = (t: (typeof STORY)[number], field: string) => t.fields.findIndex((f) => f.name === field)
const pick = (name: string, ...fields: string[]) => { const t = table(name); return t.rows.map((r) => fields.map((f) => r[at(t, f)]!)) }

test('每一列都填滿欄位，連過去的那一筆都找得到，第一欄不重複', () => {
  for (const t of STORY) {
    expect(t.rows.every((r) => r.length === t.fields.length), t.name).toBe(true)
    expect(new Set(t.rows.map((r) => r[0])).size, t.name).toBe(t.rows.length)
    for (const [i, f] of t.fields.entries()) {
      const names = t.rows.map((r) => r[i]).filter((v) => v !== null)
      if (f.linkTable) expect(names.filter((n) => !table(f.linkTable!).rows.some((r) => r[0] === n)), `${t.name}的${f.name}`).toEqual([])
      if (f.options) expect(names.filter((n) => !f.options!.includes(n as string)), `${t.name}的${f.name}`).toEqual([])
    }
  }
  for (const v of STORY_VIEWS) expect(table(v.table), v.name).toBeTruthy()
})

test('最新實測是採用的裡面最差的一次，達不達標也對', () => {
  const tests = pick('測試紀錄', '規格', '實測值', '採用')
  for (const [name, sign, goal, latest, result] of pick('設計規格', '規格', '比較', '目標值', '最新實測', '結果')) {
    const used = tests.filter(([n, , on]) => n === name && on).map(([, v]) => Number(v))
    const worst = used.length ? (sign === '≤' ? Math.max(...used) : Math.min(...used)) : null
    expect(latest, String(name)).toBe(worst)
    expect(result, String(name)).toBe(worst === null ? '還沒測' : (sign === '≤' ? worst <= Number(goal) : worst >= Number(goal)) ? '達標' : '未達標')
  }
})

test('還在草稿的說法，業務看到的是先不要給數字', () => {
  const words = new Map(pick('對外說法', '客戶需求', '對外說法', '狀態').map(([need, say, state]) => [need, { say, state }]))
  for (const [need, now, state] of pick('客戶需求', '需求', '現在能說什麼', '回覆狀態')) {
    const w = words.get(need!)!
    expect([now, state]).toEqual(w.state === '可以對外' ? [w.say, '可以回覆'] : ['還在驗證，先不要給數字', '驗證中'])
  }
})
