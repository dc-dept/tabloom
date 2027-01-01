// 用字找原檔的段落。中文沒有空格，所以每兩個字一組來比，不必另外裝斷詞或搜尋的擴充套件。

export interface Said { text: string; title: string }

const plain = (s: string) => s.normalize('NFKC').toLowerCase()
/** 每句話都有、分不出要找什麼的。 */
const COMMON = new Set(['什麼', '麼時', '時候', '哪些', '哪個', '怎麼', '多少', '請問', '有沒', '沒有', '是不', '不是', '可以', '我們', '一個', '這個', '那個', '為什', '幾個', '的是', '是什', '有什', '有哪', '檔案', '裡面'])

/** 英文與數字整段算一個，中文每兩個字一組。 */
export function grams(text: string): string[] {
  const found = new Set<string>()
  for (const [run] of plain(text).matchAll(/[a-z0-9][a-z0-9._\-/]*[a-z0-9]|[a-z0-9]|\p{Script=Han}+/gu)) {
    if (!/\p{Script=Han}/u.test(run)) { found.add(run); continue }
    const all = [...run]
    if (all.length === 1) found.add(run)
    for (let i = 0; i + 1 < all.length; i++) found.add(all[i]! + all[i + 1]!)
  }
  const kept = [...found].filter((g) => !COMMON.has(g))
  return kept.length ? kept : [...found]
}

/** 少見的字比較重要；要找的對到三成以上才算找到。 */
export function rank<T extends Said>(words: string[], all: T[]): T[] {
  if (!words.length) return []
  const texts = all.map((s) => plain(`${s.title}\n${s.text}`))
  const weight = new Map(words.map((w) => [w, Math.log(1 + (all.length + 1) / (1 + texts.filter((t) => t.includes(w)).length))]))
  const total = [...weight.values()].reduce((a, b) => a + b, 0)
  return all.map((s, i) => ({ s, score: words.reduce((sum, w) => sum + (texts[i]!.includes(w) ? weight.get(w)! : 0), 0) / total, length: texts[i]!.length }))
    .filter((x) => x.score >= 0.3).sort((a, b) => b.score - a.score || a.length - b.length).map((x) => x.s)
}
