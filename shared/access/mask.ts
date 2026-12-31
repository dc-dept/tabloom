import type { FieldKind } from '../types.ts'

// 遮罩只留下夠認出是不是同一個的部分，猜不回原本的內容。前後端共用，設定時看到的樣子就是對方會看到的。

/** 遮住全部，連有幾個字都看不出來。 */
export const COVERED = '•••'
/** 可以遮罩的類型；其他的只能選看得到或看不到。 */
export const canMask = (kind: FieldKind) => ['text', 'longtext', 'number', 'date', 'datetime', 'select', 'multi', 'person'].includes(kind)

export function maskText(kind: FieldKind, value: string): string {
  // 數字、日期與選項只要露出一點就猜得到，長文字不知道哪裡有不能看的，所以整個遮住。
  if (kind !== 'text') return COVERED
  const text = value.trim(), chars = [...text]
  if (!text) return ''
  const mail = /^([^\s@])[^\s@]*(@[^\s@]+)$/.exec(text)
  if (mail) return `${mail[1]}***${mail[2]}`
  if (/^\+?[\d\s().#-]+$/.test(text)) {
    const digits = text.replace(/\D/g, '')
    if (digits.length === 10) return `${digits.slice(0, 4)}-***-${digits.slice(-3)}`
    return digits.length > 10 ? `***${digits.slice(-4)}` : digits.length > 6 ? `***${digits.slice(-3)}` : '***'
  }
  // 身分證與居留證號碼。
  if (/^[A-Z][A-Z0-9]\d{8}$/i.test(text)) return `${text[0]}***${text.slice(-3)}`
  if (/^\p{Script=Han}{2,4}$/u.test(text)) return chars.length === 2 ? `${chars[0]}○` : `${chars[0]}${'○'.repeat(chars.length - 2)}${chars.at(-1)}`
  return `${chars.length > 5 ? chars.slice(0, 2).join('') : chars.length > 2 ? chars[0] : ''}***`
}
