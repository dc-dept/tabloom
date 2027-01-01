// 每個人教 AI 怎麼做：一份步驟就是一段文字，AI 用工具來拿。這裡是畫面與伺服器共用的型別，以及帶到別的 AI 的格式。

export const MAX_NAME = 60, MAX_WHEN = 300, MAX_STEPS = 10_000
/** 一個人在一個資料庫最多幾份；AI 每次都會看到全部的名稱，太多就挑不準。 */
export const MAX_SKILLS = 50
/** 一份最多分享給幾位。 */
export const MAX_PEOPLE = 50

/** 可以改的內容。when 是什麼時候用，AI 靠它決定要不要拿這一份。 */
export interface SkillText { name: string; when: string; steps: string }
/**
 * draft：AI 寫好、本人還沒看過。trial：試用中，只有自己能用，每次修改都先看過。on：開著。off：停用。
 * asked：同事分享給我，我還沒加入。
 */
export type SkillState = 'draft' | 'trial' | 'on' | 'off' | 'asked'
export interface SkillItem {
  id: string; name: string; when: string
  state: SkillState
  /** 我用的是第幾版；還沒加入的是會看到的那一版，AI 寫好、還沒看過的是 0。 */
  n: number
  /** 誰分享給我的；自己的沒有。 */
  from: string | null
  /** 有一件等我看：AI 寫的草稿、同事分享的，或同事改了新的一版。 */
  waits: 'draft' | 'asked' | 'newer' | null
  /** 分享給幾位；同事分享給我的是 0。 */
  people: number
  /** AI 用過幾次，最近是什麼時候。 */
  uses: number; last: string | null
}
export interface SkillVersion extends SkillText { n: number; /** 是 AI 寫的，本人看過。 */ ai: boolean; at: string }
export interface SkillReader { email: string; /** asked 是還沒加入。 */ state: 'asked' | 'on' | 'off'; n: number | null }
export interface SkillDetail extends SkillItem {
  steps: string
  /** 自己的才有，新的在前。 */
  versions: SkillVersion[]
  /** AI 寫好、等我看過的。 */
  draft: SkillText | null
  /** 同事改了新的一版，我還沒換。 */
  newer: (SkillText & { n: number }) | null
  readers: SkillReader[]
}

export interface SkillApi {
  /** 內建的步驟裡他做得到的。 */
  'GET /databases/:db/built-in-skills': { gives: { skills: (SkillText & { key: string })[] } }
  'GET /databases/:db/skills': { gives: { skills: SkillItem[] } }
  'POST /databases/:db/skills': { sends: SkillText; gives: { id: string } }
  'GET /databases/:db/skills/:id': { gives: SkillDetail }
  'PUT /databases/:db/skills/:id': { sends: SkillText & { /** 從第幾版改的。 */ base: number } }
  'PATCH /databases/:db/skills/:id': { sends: { state: 'trial' | 'on' | 'off' } }
  'DELETE /databases/:db/skills/:id': {}
  'POST /databases/:db/skills/:id/restore': {}
  'DELETE /databases/:db/skills/:id/draft': {}
  'PUT /databases/:db/skills/:id/readers': { sends: { emails: string[] } }
  'POST /databases/:db/skills/:id/join': { sends: { /** 看過的是第幾版。 */ n: number } }
  'POST /databases/:db/skills/:id/copy': { gives: { id: string } }
}

/** 裡面有網址或 email 的步驟可能叫 AI 把資料送出去，加入前特別提醒。 */
export const outward = (steps: string) => [...new Set(steps.match(/https?:\/\/[^\s「」，。、）)]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [])]

/** 改了哪幾行：-1 是拿掉的，1 是新加的，0 是沒有變的。 */
export function changedLines(before: string, after: string): { text: string; is: -1 | 0 | 1 }[] {
  const a = before.split('\n'), b = after.split('\n'), out: { text: string; is: -1 | 0 | 1 }[] = []
  // 差太多時逐行比對會很慢，也看不出什麼，直接整份換掉。
  if (a.length * b.length > 1_000_000) return [...a.map((text) => ({ text, is: -1 as const })), ...b.map((text) => ({ text, is: 1 as const }))]
  const same = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) same[i]![j] = a[i] === b[j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!)
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push({ text: a[i++]!, is: 0 }); j++ }
    else if (i < a.length && (j === b.length || same[i + 1]![j]! >= same[i]![j + 1]!)) out.push({ text: a[i++]!, is: -1 })
    else out.push({ text: b[j++]!, is: 1 })
  }
  return out
}

/** 公開的 Agent Skills 格式（agentskills.io）：一個資料夾，裡面一份 SKILL.md。name 只能用小寫英數與連字號。 */
export function skillFile({ id, name, when, steps }: SkillText & { id: string }) {
  const folder = `tabloom-${id}`, line = (text: string) => JSON.stringify(text.replace(/\s+/g, ' ').trim())
  return { folder, text: `---\nname: ${folder}\ndescription: ${line(`${name}。${when}`)}\n---\n\n# ${name.replace(/\s+/g, ' ')}\n\n這份步驟要搭配 tabloom 的工具使用。\n\n${steps.trim()}\n` }
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
/** 只放一個檔案、不壓縮的 ZIP；各家 AI 匯入技能時要的是 ZIP。 */
export function zipOne(path: string, text: string): Uint8Array<ArrayBuffer> {
  const name = new TextEncoder().encode(path), body = new TextEncoder().encode(text)
  const crc = (body.reduce((c, b) => CRC[(c ^ b) & 255]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
  const at = 30 + name.length + body.length, out = new Uint8Array(at + 46 + name.length + 22), view = new DataView(out.buffer)
  /** 兩處的開頭有一樣的欄位：需要的版本、檔名用 UTF-8、日期、檢查碼、大小、檔名長度。 */
  const same = (o: number) => { view.setUint16(o, 20, true); view.setUint16(o + 2, 0x800, true); view.setUint16(o + 8, 0x21, true); view.setUint32(o + 10, crc, true); view.setUint32(o + 14, body.length, true); view.setUint32(o + 18, body.length, true); view.setUint16(o + 22, name.length, true) }
  view.setUint32(0, 0x04034b50, true); same(4); out.set(name, 30); out.set(body, 30 + name.length)
  view.setUint32(at, 0x02014b50, true); view.setUint16(at + 4, 20, true); same(at + 6); out.set(name, at + 46)
  const end = at + 46 + name.length
  view.setUint32(end, 0x06054b50, true); view.setUint16(end + 8, 1, true); view.setUint16(end + 10, 1, true); view.setUint32(end + 12, 46 + name.length, true); view.setUint32(end + 16, at, true)
  return out
}
