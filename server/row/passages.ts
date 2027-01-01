// 用字找原檔的段落。中文沒有空格，所以每兩個字一組來比，不必另外裝斷詞或搜尋的擴充套件。

export interface Said { text: string; title: string }

/** 比對用的寫法：全形半形、大小寫都一樣。 */
export const plain = (s: string) => s.normalize('NFKC').toLowerCase()
/** 問句裡有、但分不出要找什麼的；從這裡切開，前後的字才不會黏成沒有的詞。 */
const ASKING = /請問|請教|想知道|告訴我|有沒有|是不是|能不能|會不會|要不要|可不可以|可以|應該|需要|多久|多少|多大|多高|多長|多重|什麼時候|什麼|為何|如何|怎麼樣|怎樣|怎麼|哪一?[些個種裡張份家位]|哪裡|幾[個天週月年次種]|檔案|裡面|我們|這個|那個|這些|[的了是嗎呢吧啊要有會能在和與或把被給讓請我你他她它]/gu

/** 英文與數字整段算一個，中文每兩個字一組。 */
export function grams(text: string): string[] {
  const read = (said: string) => {
    const pairs = new Set<string>(), lone = new Set<string>()
    for (const [run] of said.matchAll(/[a-z0-9][a-z0-9._\-/]*[a-z0-9]|[a-z0-9]|\p{Script=Han}+/gu)) {
      if (!/\p{Script=Han}/u.test(run)) { pairs.add(run); continue }
      const all = [...run]
      if (all.length === 1) lone.add(run)
      for (let i = 0; i + 1 < all.length; i++) pairs.add(all[i]! + all[i + 1]!)
    }
    // 只剩一個字的到處都有，有別的可以找時就不用。
    return [...(pairs.size ? pairs : lone)]
  }
  const whole = plain(text), kept = read(whole.replace(ASKING, ' '))
  return kept.length ? kept : read(whole)
}

/** 少見的字比較重要；要找的對到三成以上才算找到。哪裡都沒有的多半是剛好黏在一起的兩個字，只算一半。 */
export function rank<T extends Said>(words: string[], all: T[]): T[] {
  if (!words.length) return []
  const texts = all.map((s) => plain(`${s.title}\n${s.text}`))
  const weight = new Map(words.map((w) => { const n = texts.filter((t) => t.includes(w)).length; return [w, Math.log(1 + (all.length + 1) / (1 + n)) * (n ? 1 : 0.5)] }))
  const total = [...weight.values()].reduce((a, b) => a + b, 0)
  return all.map((s, i) => ({ s, score: words.reduce((sum, w) => sum + (texts[i]!.includes(w) ? weight.get(w)! : 0), 0) / total, length: texts[i]!.length }))
    .filter((x) => x.score >= 0.3).sort((a, b) => b.score - a.score || a.length - b.length).map((x) => x.s)
}
