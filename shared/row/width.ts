// 「Ａ４」和「A4」看起來一樣，輸入法不同就會打成兩種。搜尋與「包含」把兩種當成同一種。

/** 全形的英文、數字、標點與空白換成半形；其他字不動。 */
export const half = (text: string) => text.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replaceAll('\u3000', ' ')

/** 半形字的全形寫法；沒有的回傳 null。 */
export const full = (c: string) => (c === ' ' ? '\u3000' : /^[!-~]$/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : null)

/** 在文字裡找這幾個詞，不分大小寫、全形半形；拿來把找到的字標出來。 */
export const findsAny = (terms: string[]) => {
  const plain = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(${terms.map((t) => [...half(t)].map((c) => (full(c) ? `(?:${plain(c)}|${full(c)})` : plain(c))).join('')).join('|')})`, 'gi')
}
