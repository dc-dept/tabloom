import type { Asked, Question } from '../../../shared/database/registry.ts'

const DAY = 86_400_000

export const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00` : iso).toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric' })

/** 離現在多久，用人會說的單位。 */
export function howLong(iso: string) {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / DAY))
  return days < 60 ? `${days} 天` : days < 730 ? `${Math.floor(days / 30)} 個月` : `${Math.floor(days / 365)} 年`
}
export const ago = (iso: string) => { const s = howLong(iso); return s === '0 天' ? '今天' : s === '1 天' ? '昨天' : `${s}前` }

export function sizeText(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let n = bytes, i = 0
  while (n >= 1000 && i < units.length - 1) { n /= 1024; i++ }
  return `${n.toLocaleString('zh-TW', { maximumFractionDigits: n < 10 && i > 1 ? 1 : 0 })} ${units[i]}`
}

/** 要負責人決定的事，用一句話說。 */
export const questionText = ({ name, question, since }: Pick<Asked, 'name' | 'since'> & { question: Question }) => ({
  idle: `「${name}」已經 ${howLong(since)}沒有人用了，還要留著嗎？`,
  expired: `「${name}」的保存期限到了，還要留著嗎？`,
  objected: `「${name}」停用後，有人說還要用。`,
  archive: `「${name}」停用的時間到了，沒有人說還要用，可以封存了。`,
  delete: `「${name}」已經封存一段時間，可以決定要不要刪除了。`,
} satisfies Record<Question, string>)[question]
