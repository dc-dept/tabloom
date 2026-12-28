// 沒有 Tab 的文字：LINE 訊息、信件、PDF、Markdown、舊系統的報表。找出清單在哪幾行、每一行怎麼分欄；不需要 AI。
import { parseCsv, guessKind } from './csv.ts'
import { FIELD, labelLike, RULE, type Note } from './tidy.ts'

interface Lines {
  /** 還沒整理的一格一格。 */
  rows: string[][]
  notes: Note[]
  title?: string
  /** 第一列確定是欄位名稱。 */
  headed?: true
}

/** 名稱最後一個字是數字的，是 08:00 這種時間。 */
const PAIR = /^\s*([^：:，,。]{0,19}?[^：:，,。\d\s])\s*[：:]\s*(.*?)\s*$/
const NUMBERING = /^\s*(?:[（(]\d{1,3}[)）]|\d{1,3}[.)、．]|[-•●・▪◆*＊])\s*(?=\S)/
/** 「今天便當統計如下」「各位好」是招呼，不是標題。 */
const GREETING = /[，,。！!？?～~：:]|如下|[您你]好|早安|午安|晚安|大家|各位|哈囉|^(hi|hello|dear)\b|謝謝|感謝|麻煩|請/i
/** 12/1 是日期，不是兩格。 */
const SLASH = /(?<!\d)\/|\/(?!\d)|／/
const isBlank = (l: string) => !l.trim()
const outside = (cells: string[]): Note[] => (cells.length ? [{ text: '清單前後的文字沒有放進資料', cells }] : [])
const titleIn = (before: string[]) => { const last = before.at(-1)?.trim(); return last && last.length > 1 && last.length < 25 && !GREETING.test(last) ? last : undefined }

/** 「姓名：王小明」一行一項、空一行換下一筆，或一行就是一筆。 */
function labelled(lines: string[]): Lines | null {
  const pairOf = (l: string) => { const m = PAIR.exec(l); return m && !/^https?$/i.test(m[1]!) ? [m[1]!, m[2]!] as const : null }
  // 「姓名：小鳳，電話：0900-444-021，地址：和平街12號」
  const inline = lines.map((l) => {
    for (const mark of [/[，,]/, SLASH, /[|｜]/, /[；;]/, /、/, /\s+/]) {
      const pairs = l.replace(NUMBERING, '').split(mark).map(pairOf)
      if (pairs.length > 1 && pairs.every((p) => p !== null)) return pairs
    }
    return null
  })
  const table = (records: (readonly (readonly [string, string])[])[], rest: string[]): Lines => {
    const maps = records.map((r) => new Map(r))
    const head = [...new Set(maps.flatMap((m) => [...m.keys()]))]
    return { rows: [head, ...maps.map((m) => head.map((h) => m.get(h) ?? ''))], notes: outside(rest), title: titleIn(rest.slice(0, 1)), headed: true }
  }
  const found = inline.filter((p) => p !== null)
  if (found.length > 1 && found.every((p) => p[0]![0] === found[0]![0]![0]) && found.length * 2 >= lines.filter((l) => !isBlank(l)).length) return table(found, lines.filter((l, i) => !inline[i] && !isBlank(l)))

  const blocks: string[][] = [[]]
  for (const l of lines) if (isBlank(l)) blocks.push([]); else blocks.at(-1)!.push(l)
  const whole = blocks.filter((b) => b.length)
  const read = whole.map((b) => b.map(pairOf))
  const good = read.map((b) => b.every((p) => p !== null) && new Set(b.map((p) => p![0])).size === b.length)
  const records = read.filter((_, i) => good[i]) as [string, string][][]
  if (!records.some((b) => b.length > 1)) return null
  // 前後的招呼與標題可以不是「名稱：內容」；夾在中間的不行，每一筆也要有一樣的名稱。
  const first = good.indexOf(true), last = good.lastIndexOf(true), rest = whole.filter((_, i) => !good[i]).flat()
  if (good.slice(first, last + 1).includes(false) || rest.length && (records.length < 2 || !records.every((b) => b.some(([k]) => records[0]!.some(([x]) => x === k)))) || rest.length > records.flat().length) return null
  return table(records, rest)
}

/** 網頁上的卡片：每一格自己一行，每一筆之間空一行。 */
function stackedCells(lines: string[]): Lines | null {
  const blocks = lines.join('\n').trim().split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()))
  const size = blocks[0]!.length
  if (blocks.length < 3 || size < 2 || size > 30 || blocks.some((b) => b.length !== size || b.some((c) => c.length > 60 || /[。！？]$/.test(c)))) return null
  const kinds = blocks[0]!.map((_, c) => guessKind(blocks.slice(1).map((b) => b[c]!)))
  return kinds.some((k) => k !== 'text') ? { rows: blocks, notes: [] } : null
}

/** Markdown 與終端機畫的表格。 */
function piped(lines: string[]): Lines | null {
  const is = (l: string) => /[|｜│].*[|｜│]/.test(l)
  const first = lines.findIndex(is), last = lines.findLastIndex(is)
  if (first < 0 || lines.filter(is).length < 2) return null
  const drawn = (l: string) => /^[\s+|｜│:：=\-─┼├┤┌┐└┘┬┴]+$/.test(l) && /[-=─]{2}/.test(l)
  const inside = lines.slice(first, last + 1).filter((l) => !drawn(l) && !isBlank(l))
  if (!inside.every(is)) return null
  const rows = inside.map((l) => l.trim().replace(/^[|｜│]|[|｜│]$/g, '').split(/[|｜│]/).map((c) => c.replace(/\*\*|`/g, '').trim()))
  const before = lines.slice(0, first).filter((l) => !isBlank(l) && !drawn(l)), after = lines.slice(last + 1).filter((l) => !isBlank(l) && !drawn(l))
  // 名稱底下的 | --- | 表示上面一列就是欄位名稱。
  const ruled = drawn(lines[first + 1] ?? '') && rows[0]!.every(labelLike)
  return { rows, notes: outside([...before, ...after]), title: titleIn(before), ...ruled && { headed: true as const } }
}

/** 每一行用同一個符號分成同樣幾格。 */
function delimited(lines: string[]): Lines | null {
  const written = lines.filter((l) => !isBlank(l)).length
  for (const mark of [';', '；', ',', '，', '｜', '/', '、', ' '] as const) {
    // 分組的「教室組」夾在中間，只有一格；編號不算一格。
    const plain = lines.map((l) => l.trim())
    const cut = (l: string) => (mark === ' ' ? l.split(/\s+/) : mark === ',' || mark === ';' ? parseCsv(l, mark)[0] ?? [''] : l.split(mark === '/' ? SLASH : mark)).map((c) => c.trim())
    const split = plain.map((l) => (l && !RULE.test(l) ? cut(l) : []))
    const counts = new Map<number, number>()
    for (const p of split) if (p.length > 1) counts.set(p.length, (counts.get(p.length) ?? 0) + 1)
    const [size, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
    if (n < (size > 2 && n === written ? 2 : 3)) continue
    const first = split.findIndex((p) => p.length === size), last = split.findLastIndex((p) => p.length === size)
    const inside = split.slice(first, last + 1).filter((p) => p.length)
    if (n < inside.length * 0.6 || n * 2 < written || inside.some((p) => p.length !== size && p.length !== 1)) continue
    const numbered = plain.slice(first, last + 1).filter((l) => l && NUMBERING.test(l)).length === inside.length
    const cells = numbered ? inside.map((_, i) => cut(plain.slice(first, last + 1).filter(Boolean)[i]!.replace(NUMBERING, ''))) : inside
    // 去掉編號之後，每一行還是一樣多格。
    const width = Math.max(...cells.map((c) => c.length))
    if (width < 2 || cells.some((c) => c.length !== width && c.length !== 1)) continue
    const full = cells.filter((c) => c.length === width)
    if (full.some((r) => r.some((c) => c.length > 40 || /[。！!？?]$/.test(c)))) continue
    // 一句話裡也有逗號和空格：要有一欄是數字或日期、第一列像欄位名稱，或同樣的內容一再出現。
    const columns = full[0]!.map((_, c) => full.slice(1).map((r) => r[c]!).filter(Boolean))
    const typed = columns.some((c) => c.length > 1 && (guessKind(c) !== 'text' || c.every((v) => /\d/.test(v))))
    const names = full[0]!.every(labelLike) && full[0]!.filter((v) => FIELD.test(v)).length * 2 >= width
    const repeated = width > 2 && columns.some((c) => new Set(c).size < c.length)
    const chinese = full.every((r) => r.some((c) => /[\u4e00-\u9fff]/.test(c)))
    if (!typed && !names && !(repeated && (mark !== ' ' || chinese)) && !(mark === ',' && full.length === written)) continue
    const before = lines.slice(0, first).filter((l) => !isBlank(l)), after = lines.slice(last + 1).filter((l) => !isBlank(l))
    return { rows: cells.map((c) => (c.length === width ? c : [c[0]!, ...Array<string>(width - 1).fill('')])), title: titleIn(before), notes: [
      { text: `每一行已經用${mark === ' ' ? '空格' : `「${mark}」`}分成 ${width} 欄。`, guess: 'split', undo: '不要分欄' },
      ...numbered ? [{ text: '每一行最前面的編號沒有放進資料。' }] : [], ...outside([...before, ...after]),
    ] }
  }
  return null
}

/** 用好幾個空格對齊的報表，位置由 tidy 來切。 */
const aligned = (lines: string[]) => lines.filter((l) => (l.trim().match(/\S\s{2,}(?=\S)/g)?.length ?? 0) > 1).length

export function readText(text: string): Lines | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trimEnd())
  const table = piped(lines) ?? labelled(lines)
  if (table) return table
  const written = lines.filter((l) => !isBlank(l))
  if (aligned(written) > 2 && aligned(written) * 2 >= written.filter((l) => !RULE.test(l)).length) return { rows: lines.map((l) => [l]), notes: [] }
  // 兩欄的對齊：「林小姐    分機 123」。
  const pairs = written.map((l) => l.trim().split(/\s{2,}|\t/))
  if (written.length > 2 && pairs.every((p) => p.length === pairs[0]!.length) && pairs[0]!.length > 1) return { rows: pairs, notes: [{ text: `每一行已經用空格分成 ${pairs[0]!.length} 欄。`, guess: 'split', undo: '不要分欄' }] }
  return stackedCells(lines) ?? delimited(lines)
}
