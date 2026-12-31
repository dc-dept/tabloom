// 會議紀錄、交辦事項：「王小明：更換燈管（1/5 前）」一行一件事，分成負責人、事項、期限。

const NUMBERED = /^\s*(?:[（(]?\d{1,3}[)）.、．]\s*(?!\d)|[①-⑳•‧∙●・▪◆*＊☐□✓✔➤►▶]\s*|[-–]\s+)/
const DAY = String.raw`(?:\d{4}\s*[/.\-年]\s*)?\d{1,2}\s*(?:[/.]|月)\s*\d{1,2}\s*日?(?:\s*[(（][一二三四五六日天][)）])?`
const BY = '(?:(?:以|之)?前(?:完成|交)?|截止|到期|前?完成|前?交)'
// 名字很短，也不會有數字；「地點：三樓」這種說明不算。
const WHO = String.raw`[^\s\d：:，,。()（）]{2,8}(?:[、,，/和及與]\s*[^\s\d：:，,。()（）]{2,8}){0,3}`
const NOT_PEOPLE = /^(時間|地點|日期|主席|紀錄|記錄|出席|列席|主題|議題|備註|附件|決議|結論|電話|說明|會議|名稱|總計|合計|下次|星期.|週.)/
const SHAPES: { test: RegExp; at: [number, number, number] }[] = [
  { test: new RegExp(`^(${WHO})\\s*[：:]\\s*(.+?)\\s*[（(]\\s*(${DAY})\\s*${BY}?\\s*[)）]$`), at: [1, 2, 3] },
  { test: new RegExp(`^(${WHO})\\s*[：:]\\s*(.+?)[，,\\s]+(${DAY})\\s*${BY}$`), at: [1, 2, 3] },
  { test: new RegExp(`^(${WHO})\\s*[：:]\\s*(${DAY})\\s*${BY}\\s*[，,]?\\s*(.+)$`), at: [1, 3, 2] },
  { test: new RegExp(`^(.+?)\\s*[（(]\\s*(${WHO})\\s*[，,、\\s]\\s*(${DAY})\\s*${BY}?\\s*[)）]$`), at: [2, 1, 3] },
]
const PLAIN = new RegExp(`^(${WHO})\\s*[：:]\\s*(.+)$`)

/** 看不出是交辦事項就是 null。沒寫期限的留空白；others 是前後沒有放進來的文字。 */
export function minutesOf(lines: string[]): { rows: string[][]; others: string[]; before: string[] } | null {
  const written = lines.map((l) => l.trim()).filter(Boolean)
  const read = written.map((l) => {
    const text = l.replace(NUMBERED, '').replace(/[。；;]$/, '')
    for (const { test, at } of SHAPES) {
      const m = test.exec(text)
      if (m && !NOT_PEOPLE.test(m[at[0]]!)) return { dated: true, cells: at.map((k) => m[k]!.trim()) }
    }
    const m = PLAIN.exec(text)
    return m && !NOT_PEOPLE.test(m[1]!) ? { dated: false, cells: [m[1]!, m[2]!.trim(), ''] } : null
  })
  const dated = read.filter((r) => r?.dated).length, items = read.filter(Boolean).length
  // 大部分都要寫了期限，才不會把一般的兩欄清單當成交辦事項。
  if (dated < 2 || dated * 10 < items * 7 || items * 2 < written.length) return null
  const first = read.findIndex(Boolean)
  return { rows: [['負責人', '事項', '期限'], ...read.flatMap((r) => (r ? [r.cells.map((c, i) => (i === 2 ? c.replace(/\s*[(（][一二三四五六日天][)）]$/, '') : c))] : []))], others: written.filter((_, i) => !read[i]), before: written.slice(0, first) }
}
