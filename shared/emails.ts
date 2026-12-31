/** 使用者貼上的一串 email：看得懂的，以及寫錯、不會送出的。 */
export interface Typed { emails: string[]; wrong: string[]; /** 用全形字打的，已經換成半形。 */ fixed: string[] }

/** 中文輸入法打出來的全形字（ａ４＠）看起來一樣，卻是別的字，那樣的帳號沒有人登入得了。 */
export const half = (text: string) => text.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))

const GOOD = /^[!-?A-~]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d-]{2,}$/i
const APART = /[\s<>,;、，；"'()（）]+/

/** 名字可以一起貼（「王小明 <a@example.com>」），只有整段都找不到 email，或有一段像 email 卻不完整時才算寫錯。 */
export function readEmails(raw: string): Typed {
  const text = half(raw), typed = raw.toLowerCase()
  const emails = new Set<string>(), wrong = new Set<string>()
  for (const entry of text.split(/[\n;；]+/)) {
    // 「Wang, Amy <a@example.com>」的逗號是名字的一部分。
    for (const part of entry.includes('<') ? [entry] : entry.split(/[,，、]+/)) {
      const words = part.split(APART).map((w) => w.replace(/^mailto:/i, '').replace(/[.。]+$/, '')).filter(Boolean)
      const good = words.filter((w) => GOOD.test(w)), bad = words.filter((w) => !GOOD.test(w) && w.includes('@'))
      for (const w of good) emails.add(w.toLowerCase())
      for (const w of bad) wrong.add(w)
      if (!good.length && !bad.length && part.trim()) wrong.add(part.trim())
      // 「a@example.com bob.example.com」：旁邊那個少打了 @。
      else if (!entry.includes('<')) for (const w of words) if (/^[\w-]+(\.[\w-]+)+$/.test(w)) wrong.add(w)
    }
  }
  return { emails: [...emails], wrong: [...wrong], fixed: [...emails].filter((e) => !typed.includes(e)) }
}

/** 邊打邊提醒時，還在打的最後一個先不說。 */
export const typedSoFar = (text: string) => readEmails(/[\n,;、，；]\s*$/.test(text) ? text : text.replace(/[^\n,;、，；]*$/, '')).wrong

export const fixedText = (fixed: string[]) => `全形字已經換成半形：${wrongText(fixed)}`
export const wrongText = (wrong: string[]) => `${wrong.slice(0, 5).map((w) => `「${w.slice(0, 60)}」`).join('')}${wrong.length > 5 ? `等 ${wrong.length} 個` : ''}`
