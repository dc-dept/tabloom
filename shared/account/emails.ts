/** 中文輸入法打出來的全形字（ａ４＠）看起來一樣，卻是別的字，那樣的帳號沒有人登入得了。 */
export const half = (text: string) => text.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))

export const wrongText = (wrong: string[]) => `${wrong.slice(0, 5).map((w) => `「${w.slice(0, 60)}」`).join('')}${wrong.length > 5 ? `等 ${wrong.length} 個` : ''}`
