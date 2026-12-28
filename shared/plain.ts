// 沒有 Tab 的文字：LINE 訊息、信件、PDF、Markdown、舊系統的報表。找出清單在哪幾行、每一行怎麼分欄；不需要 AI。
import { parseCsv, guessKind } from './csv.ts'
import { readDate, readNumber } from './values.ts'
import { byPosition, FIELD, labelLike, RULE, type Note } from './tidy.ts'

interface Lines {
  /** 還沒整理的一格一格。 */
  rows: string[][]
  notes: Note[]
  title?: string
  /** 第一列是不是欄位名稱；看不出來時不寫。 */
  headed?: boolean
}

/** 名稱最後一個字是數字的，是 08:00 這種時間。 */
const PAIR = /^\s*([^：:，,。]{0,19}?[^：:，,。\d\s])\s*[：:]\s*(.*?)\s*$/
const NUMBERING = /^\s*(?:[（(]\d{1,3}[)）]|\d{1,3}[.)、．](?!\d)|[①-⑳]|[•‧∙●・▪◆]|[-*＊☐□✓✔➤►▶](?=\s))\s*(?=\S)/
const LABEL_MARK = /[：:]/
const SENTENCE = /[。！!？?；]$/
/** 組名「部門：研發部」。 */
const KEYED = /^([^：:]{1,12}?)\s*(?:(?<!\d)[：:]|[：:](?!\d\d))\s*(.+)$/
/** 「今天便當統計如下」「各位好」是招呼，不是標題。 */
const GREETING = /[，,。！!？?～~：:]|如下|[您你]好|早安|午安|晚安|大家|各位|哈囉|^(hi|hello|dear)\b|謝謝|感謝|麻煩|老闆|明天|今天|幫我|請(?![款假購領])/i
/** 12/1 是日期，不是兩格。 */
const SLASH = /(?<![\d元])\/|(?<=\d)\/(?!\d)|／/
/** 前面的圖案只是裝飾。 */
const DECOR = /^[\p{Extended_Pictographic}\ufe0f\u200d\s]+(?=\S)/u
/** 「40 元」「$ 12,000」中間的空格不是分欄。 */
const tight = (l: string) => l.replace(/(?<=(?:^|[\s$：:])[\d.,]+)\s+(?=(?:元|塊|萬元|克|公克|公斤|斤|秒|分鐘|小時|天|盒|包|份|個|位|箱|瓶|張|組|件|杯|顆|袋|條|公里|公尺|cm|kg|g|ml)(?:\s*$|[，,、/]))/g, '').replace(/(?<=[$＄])\s+(?=\d)/g, '')
const isBlank = (l: string) => !l.trim()
const outside = (cells: string[]): Note[] => (cells.length ? [{ text: '清單前後的文字沒有放進資料', cells }] : [])
const titleIn = (before: string[]) => { const last = before.at(-1)?.trim(); return last && last.length > 1 && last.length < 25 && !GREETING.test(last) ? last : undefined }

/** 「姓名：王小明」一行一項、空一行換下一筆，或一行就是一筆。 */
function labelled(lines: string[]): Lines | null {
  // 「📍地址」「- 書名」前面的符號不是名稱。
  const pairOf = (l: string) => { const m = PAIR.exec(l.replace(NUMBERING, '')), name = m?.[1]!.replace(/^[\p{Extended_Pictographic}\ufe0f\s]+/u, ''); return m && name && !/^https?$/i.test(name) && !(!m[2] && /如下$/.test(name)) ? [name, m[2]!] as const : null }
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

  // 「1.」自己一行，底下才是內容。
  const numbers = lines.filter((l, i) => /^\s*\d{1,3}[.、)）]?\s*$/.test(l) && pairOf(lines[i + 1] ?? ''))
  if (numbers.length > 1) lines = lines.map((l) => (numbers.includes(l) ? '' : l))
  const blocks: string[][] = [[]]
  for (const l of lines) if (isBlank(l) || RULE.test(l)) blocks.push([]); else blocks.at(-1)!.push(l)
  // 緊接在前後的一句話，和每張卡片都有的「查看地圖」，自成一段。
  const whole = blocks.filter((b) => b.length).flatMap((b) => {
    const at = b.map(pairOf), first = at.findIndex(Boolean), last = at.findLastIndex(Boolean)
    return first < 0 || last === first ? [b] : [b.slice(0, first), b.slice(first, last + 1), b.slice(last + 1)].filter((x) => x.length)
  })
  const read = whole.map((b) => b.map(pairOf))
  const good = read.map((b) => b.every((p) => p !== null) && b.some((p) => p![1]) && new Set(b.map((p) => p![0])).size === b.length)
  const records = read.filter((_, i) => good[i]) as [string, string][][]
  if (!records.some((b) => b.length > 1)) return null
  const drawn = [...new Set(lines.filter((l) => RULE.test(l)).map((l) => l.trim()))]
  // 前後的招呼與標題可以不是「名稱：內容」；夾在中間的不行，每一筆也要有一樣的名稱。
  const first = good.indexOf(true), last = good.lastIndexOf(true), rest = whole.filter((_, i) => !good[i]).flat()
  const buttons = new Set(rest.filter((l) => l.length < 12 && rest.filter((x) => x === l).length >= records.length - 1))
  if (whole.slice(first, last + 1).some((b, i) => !good[first + i] && !b.every((l) => buttons.has(l))) || rest.length && (records.length < 2 && records[0]!.length < 3 || !records.every((b) => b.some(([k]) => records[0]!.some(([x]) => x === k)))) || rest.length > records.flat().length * (records.length === 1 && records[0]!.length > 3 ? 3 : 1)) return null
  return table(records, [...new Set(rest), ...drawn, ...numbers.map((l) => l.trim())])
}

/** 網頁上的卡片：每一格自己一行，每一筆之間空一行。 */
function stackedCells(lines: string[]): Lines | null {
  const blocks = lines.join('\n').trim().split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()))
  const typical = (list: string[][], single = false) => { const kinds = list[0]!.map((_, c) => list.map((b) => b[c]!)).map((v) => guessKind(v) !== 'text' || v.every((x) => /\d/.test(x)) || v[0]!.length > 1 && new Set(v).size > 1 && v.every((x) => x.at(-1) === v[0]!.at(-1) && /[市縣區元號]$/.test(x))); return kinds.some(Boolean) && !(single && kinds.every(Boolean)) }
  if (blocks.length === 1) {
    // 中間沒有空行，但每幾行就重來一次；第一行可能是標題。
    const [all] = blocks
    for (const [skip, drop] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const list = all!.slice(skip, all!.length - drop)
      if (list.every((l) => /[市縣區元號]$/.test(l)) || !list.every((l) => l.length < 30 && !SENTENCE.test(l) && !/[\s，,；;：、|]|:(?!\d\d)/.test(l.replace(/(?<=\d),(?=\d{3})/g, '')) && !SLASH.test(l))) continue
      const size = [2, 3, 4, 5, 6].find((k) => list.length % k === 0 && list.length >= k * 3 && (typical(chunks(list, k), true) || k > 2 && chunks(list, k)[0]!.every((v) => labelLike(v) && !/\d/.test(v)) && list.length >= k * 4 && typical(chunks(list, k).slice(1), true)))
      if (size) return { rows: chunks(list, size), notes: outside([...all!.slice(0, skip), ...all!.slice(all!.length - drop)]), title: titleIn(all!.slice(0, skip)) }
    }
    return null
  }
  const sizes = blocks.map((b) => b.length), size = sizes.toSorted((a, b) => sizes.filter((x) => x === b).length - sizes.filter((x) => x === a).length)[0]!
  const first = sizes.indexOf(size), last = sizes.lastIndexOf(size), inside = blocks.slice(first, last + 1)
  if (inside.length < 3 || size < 2 || size > 30 || inside.some((b) => b.length !== size || b.some((c) => c.length > 60 || SENTENCE.test(c))) || blocks.length - inside.length > 2) return null
  const before = blocks.slice(0, first).flat()
  return typical(inside.slice(1)) ? { rows: inside, notes: outside([...before, ...blocks.slice(last + 1).flat()]), title: titleIn(before) } : null
}
const chunks = (list: string[], size: number) => Array.from({ length: list.length / size }, (_, i) => list.slice(i * size, (i + 1) * size))

/** 「14:02 黃組長 明天早會改到九點」：時間、名字，其餘都是訊息。 */
function chat(lines: string[]): Lines | null {
  const SAID = /^((?:上午|下午|[AP]M\s?)?\s*\d{1,2}:\d\d(?:\s?[AP]M)?)\s+(\S+)\s+(.+)$/i
  const written = lines.map((l) => l.trim()).filter(Boolean), said = written.map((l) => SAID.exec(l))
  const first = said.findIndex(Boolean)
  if (said.filter(Boolean).length < 3 || said.filter(Boolean).length * 2 < written.length || said.some((m) => m && LABEL_MARK.test(m[2]!))) return null
  // 聊天的人會一再出現；「09:00 小美 洗牙」每一列都是不同的人，是預約表。
  const people = said.flatMap((m) => (m ? [m[2]!] : []))
  if (new Set(people).size === people.length) return null
  const isDay = (l: string) => !!readDate(l) || /^\d{4}[./-]\d{1,2}[./-]\d{1,2}/.test(l) && l.length < 20
  const days = written.flatMap((l, i) => (!said[i] && isDay(l) && said[i + 1] ? [i] : []))
  const rows: string[][] = [], rest: string[] = []
  let day = ''
  for (const [i, l] of written.entries()) {
    const m = said[i]
    if (m) rows.push([...days.length ? [day] : [], m[1]!, m[2]!, m[3]!])
    else if (days.includes(i)) day = l
    else if (i < first) rest.push(l)
    // 一則訊息寫了好幾行。
    else rows.at(-1)!.push(`${rows.at(-1)!.pop()}\n${l}`)
  }
  return { rows: [[...days.length ? ['日期'] : [], '時間', '名字', '訊息'], ...rows], notes: outside(rest), headed: true }
}

/** Markdown 與終端機畫的表格。 */
function piped(lines: string[]): Lines | null {
  const is = (l: string) => /[|｜│].*[|｜│]/.test(l)
  const first = lines.findIndex(is), last = lines.findLastIndex(is)
  if (first < 0 || lines.filter(is).length < 2) return null
  const drawn = (l: string) => /^[\s+|｜│:：=\-─┼├┤┌┐└┘┬┴]+$/.test(l) && /[-=─]{2}/.test(l)
  const inside = lines.slice(first, last + 1).filter((l) => !drawn(l) && !isBlank(l))
  // 每一張表上面各有一個小標題。
  const heads = inside.filter((l) => !is(l))
  if (heads.length && !(heads.length > 0 && inside.every((l, i) => is(l) || l.trim().length < 30 && is(inside[i + 1] ?? '') && is(inside[i - 1] ?? '')))) return null
  let rows = inside.filter(is).map((l) => l.trim().replace(/^[|｜│]|[|｜│]$/g, '').split(/[|｜│]/).map((c) => c.replace(/\*\*|`/g, '').trim()))
  // 每一列最前面都有「▶」。
  const pointed = rows.length > 2 && rows.every((r) => /^[^\p{L}\p{N}\s"'(（【《「$+-]\s*\S/u.test(r[0]!) && r[0]![0] === rows[0]![0]![0])
  if (pointed) rows = rows.map((r) => r.with(0, r[0]!.slice(1).trim()))
  const before = lines.slice(0, first).filter((l) => !isBlank(l) && !drawn(l)), after = lines.slice(last + 1).filter((l) => !isBlank(l) && !drawn(l))
  if (heads.length) {
    // 同樣的欄位名稱重複出現，才是同一份表格分成好幾段。
    const same = (r: string[]) => r.join('\t') === rows[0]!.join('\t')
    if (rows.filter(same).length !== heads.length + 1 || !before.length) return null
    const names = [before.pop()!, ...heads].map((h) => h.trim().replace(/^#+\s*|[：:]$/g, ''))
    let k = -1
    rows = [['分組', ...rows[0]!], ...rows.flatMap((r) => { if (same(r)) { k++; return [] } return [[names[k]!, ...r]] })]
  }
  // 名稱底下的 | --- | 表示上面一列就是欄位名稱。
  const ruled = drawn(lines[first + 1] ?? '') && rows[0]!.every(labelLike)
  return { rows, notes: [...pointed ? [{ text: '每一行最前面的編號或符號沒有放進資料。' }] : [], ...outside([...before, ...after, ...new Set(lines.filter((l) => drawn(l) && l.trim().startsWith('+')).map((l) => l.trim()))])], title: titleIn(before), ...ruled && { headed: true } }
}

/** 一行怎麼分成好幾格。數字裡的逗號、日期裡的斜線、日期和時間中間的空格都不分。 */
const COMMA = /，|(?<!(?<![\d/.:-])[1-9]\d{0,2}(?:,\d{3})*),|,(?!\d{3}(?![\d/-]))/, COLON = /\s*(?:(?<!\d)[：:]|[：:](?!\d\d(?!\d)))\s*|\s+[—–-]+\s+|\s*(?:→|⇒|->|=>)\s*/
const lead = (rest: RegExp) => (l: string) => { const m = COLON.exec(l); return m && m.index > 0 && m.index + m[0].length < l.length ? [l.slice(0, m.index), ...l.slice(m.index + m[0].length).split(rest)] : [l] }
const SPACE = /(?<!\d[-/.]\d{1,2})\s+|\s+(?!\d{1,2}:\d\d)/
const CUTS: { by: string; cut: (l: string) => string[]; mixed?: boolean; strict?: boolean }[] = [
  // 名稱寫得清清楚楚的 CSV，3,360 是兩格。
  { by: '「,」', cut: (l) => parseCsv(l, ',')[0] ?? [''], strict: true }, { by: '「<」', cut: (l) => { const m = /^(.+?)\s*[<＜]([^<>＜＞\s]+@[^<>＜＞\s]+)[>＞]\s*[;,；，]?$/.exec(l); return m ? [m[1]!, m[2]!] : [l] } },
  { by: '「-」', cut: (l) => l.split(/\s+[-–—]+\s+/) }, { by: '「→」', cut: (l) => l.split(/\s*(?:→|⇒|->|=>)\s*/) }, { by: '「…」', cut: (l) => l.split(/\s*(?:[.．]{3,}|…+|[·‧・]{3,}|_{3,})\s*/) }, { by: '「=」', cut: (l) => l.split(/\s*[=＝]\s*/) },
  { by: '空格與括號', mixed: true, cut: (l) => { const m = /^(.+?)\s*[（(]([^（()）]{2,})[)）]$/.exec(l); return m ? [...m[1]!.split(SPACE), m[2]!] : [l] } },
  { by: '「-」', cut: (l) => { const c = l.split(/(?<=[^\s\d])-(?=[^\s-])/); return c.length > 1 && (c.length > 2 ? /[\u4e00-\u9fff]/.test(l) : c.every((v) => /^[\u4e00-\u9fff]+$/.test(v))) ? c : [l] } },
  { by: '「;」', cut: (l) => parseCsv(l, ';')[0] ?? [''] }, { by: '「；」', cut: (l) => l.split('；') },
  { by: '「,」', cut: (l) => (l.includes('"') ? parseCsv(l, ',')[0] ?? [''] : l.split(COMMA)) },
  { by: '「/」', cut: (l) => l.split(/\s+[/|]\s+/) }, { by: '「/」', cut: (l) => l.split(SLASH) }, { by: '「｜」', cut: (l) => l.split('｜') }, { by: '「、」', cut: (l) => l.split('、') },
  { by: '「：」', cut: (l) => lead(/(?!)/)(l) }, { by: '「：」與「、」', cut: lead(/、/) }, { by: '「：」與「，」', cut: lead(COMMA) }, { by: '「：」與「/」', cut: lead(SLASH) }, { by: '「：」與空格', cut: lead(SPACE) },
  { by: '空格', cut: (l) => l.split(SPACE) }, { by: '空格', cut: (l) => l.split(/\s{2,}/) },
  { by: '數量', cut: (l) => { const m = /^(.+?)\s*(?:[x×*＊]\s*(\d+)|([+＋]\d+))$/i.exec(l); return m ? [m[1]!, m[2] ?? m[3]!] : [l] } },
  { by: '空格與「/」', mixed: true, cut: (l) => (!/[/／]/.test(l) ? [l] : l.split(SPACE).flatMap((c) => c.split(/(?<=[\u4e00-\u9fff])(?<!元)[/／](?=[\u4e00-\u9fff])/))) },
  { by: '空格與「,」', mixed: true, cut: (l) => (!/[，,]/.test(l) ? [l] : l.split(COMMA).flatMap((c) => c.trim().split(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/))) },
]

/** 像不像一列欄位名稱：每一格都很短、沒有數字。 */
const columnsLike = (cells: string[]) => cells.every((c) => labelLike(c) && !/\d/.test(c) && c.length < 7) && !cells.some((c) => /[表單錄冊]$/.test(c))

/** 少寫一格的那一行，空的是哪一欄：看每一格像哪一欄的內容。看不出來是 null。 */
function gapOf(row: string[], columns: string[][], optional: boolean): { gap: number; sure: boolean } | null {
  const amount = (v: string) => { const n = readNumber(v.replace(/^[x×*＊]\s*(?=\d+$)/i, '')); return n && Number(n.value) }
  const looks = columns.map((c) => {
    const numbers = c.map(amount), kind = c.length && numbers.every((n) => n !== null) ? 'number' : c.length && c.every((v) => readDate(v)) ? 'date' : 'text'
    const sizes = numbers.map((n) => Math.abs(n ?? 0)).filter(Boolean)
    return { kind, low: Math.min(...sizes) / 5, high: Math.max(...sizes) * 5, comma: c.every((v) => /[,$＄]/.test(v)), plain: !c.some((v) => /[,$＄]/.test(v)), seen: new Set(c) }
  })
  const fits = (v: string, i: number, close: boolean) => {
    const { kind, low, high, comma, plain, seen } = looks[i]!, n = amount(v)
    if (kind === 'number') return n !== null && (!close || Math.abs(n) >= low && Math.abs(n) <= high && !(plain && /[,$＄]/.test(v)) && !(comma && Math.abs(n) > 999 && !/[,$＄]/.test(v)))
    if (kind === 'date') return !!readDate(v)
    // 別的欄位一再出現的「葷」，放在這一欄就不像。
    return !close || seen.has(v) || n === null && !readDate(v) && !looks.some((l) => l !== looks[i] && l.seen.has(v))
  }
  for (const close of [true, false]) {
    const gaps = columns.flatMap((_, g) => (row.every((v, k) => fits(v, k < g ? k : k + 1, close)) ? [g] : []))
    if (gaps.length === 1) return { gap: gaps[0]!, sure: close && gaps[0] === columns.length - 1 }
    // 「小安 雞腿飯」：最後面的備註有的寫、有的沒寫。
    if (gaps.length) return optional && gaps.includes(columns.length - 1) || looks.slice(gaps[0]).every((l) => l.kind === 'text') && gaps.includes(columns.length - 1) ? { gap: columns.length - 1, sure: false } : null
  }
  return null
}

const shortNotes = (short: string[], unclear: string[]): Note[] => [
  ...unclear.length ? [{ text: '這幾行少了格子，看不出少的是哪一欄，沒有放進來', cells: unclear }] : [],
  ...short.length ? [{ text: '這幾行少一格，已經依內容放到比較像的欄位，請對一下', cells: short }] : [],
]

/** 每一行用同一種寫法分成同樣幾格。 */
function delimited(lines: string[]): Lines | null {
  // 「🚌 第一車」「✨嬰兒推車」前面的圖案只是裝飾。
  const raw = lines.map((l) => (RULE.test(l) ? '' : l.trim())), plain = raw.map((l) => tight(l.replace(DECOR, ''))), written = plain.filter(Boolean).length
  // 「◆報到組」底下是「・簽到：小麗」：兩種記號，少的那一種是組名。
  const signs = plain.map((l) => { const m = NUMBERING.exec(l)?.[0].trim(); return m && (/[\d①-⑳]/.test(m) ? '1' : m) })
  const sign = [...new Set(signs.filter(Boolean))].sort((a, b) => signs.filter((x) => x === b).length - signs.filter((x) => x === a).length)[0]
  const marked = signs.map((s) => !!s && s === sign), from = marked.indexOf(true), to = marked.lastIndexOf(true)
  // 編號或「-」要連著好幾行才算。
  const items = marked.filter(Boolean).length, among = plain.slice(from, to + 1).filter(Boolean).length
  const bare = items > 2 && items * 3 >= among * 2 ? plain.map((l) => l.replace(NUMBERING, '')) : plain
  // 編號上面緊接著的一行可以是欄位名稱。
  let headLine = from - 1
  while (headLine >= 0 && !plain[headLine]) headLine--
  if (headLine >= 0 && /\d/.test(plain[headLine]!)) headLine = -1
  let best: { score: number; result: Lines } | null = null
  for (const { by, cut, mixed, strict } of CUTS) {
    const split = bare.map((l) => (l ? cut(l).map((c) => c.trim()) : []))
    const counts = new Map<number, number>()
    for (const p of split) if (p.length > 1) counts.set(p.length, (counts.get(p.length) ?? 0) + 1)
    if (!counts.size) continue
    const [usual, most] = [...counts].sort((a, b) => b[1] - a[1])[0]!
    // 最後面的備註有的寫、有的沒寫。
    const more = [usual - 1, usual + 1].filter((k) => k > 1 && (counts.get(k) ?? 0) > 1).sort((a, b) => counts.get(b)! - counts.get(a)!)[0]
    for (const sizes of more && !mixed ? [[usual], [Math.min(usual, more), Math.max(usual, more)]] : [[usual]]) {
      const width = sizes.at(-1)!, fits = (i: number) => !/^#+\s/.test(plain[i]!) && sizes.includes(split[i]!.length) && (items === 0 || bare === plain || marked[i] || i === headLine && split[i]!.length === width)
      const all = split.flatMap((_, i) => (fits(i) ? [i] : []))
      // 「大家好，今天 10:30 截止」剛好也分成一樣多格。
      const polite = (i: number) => by.includes('空格') && GREETING.test(plain[i]!.replace(/(?<=\d),(?=\d{3})/g, '')) && !all.slice(1, -1).some((k) => GREETING.test(plain[k]!))
      if (all.length > 3 && polite(all[0]!)) all.shift()
      if (all.length > 3 && polite(all.at(-1)!)) all.pop()
      // 最前面的標題、最後面的「剩餘 1,582 元」也可能一樣多格：去掉之後每一欄才一致。
      for (const main of all.length > 4 ? [all, all.slice(0, -1), all.slice(1)] : [all]) {
      const held = new Set(main)
      // 「方大同 1.5小時」夾在中間，只少寫了最後一格。
      const at = width > 2 && sizes.length === 1 && !mixed ? split.flatMap((p, i) => (held.has(i) || bare !== plain && marked[i] && p.length === width - 1 || i > main[0]! && i < main.at(-1)! && p.length === width - 1 && !/^#|[：:]$/.test(plain[i]!) ? [i] : [])) : [...main], kept0 = new Set(at)
      // 「晨光早點 價目表」底下緊接著組名：是標題，不是第一筆。
      if (at.length > 3) {
        const next = plain.findIndex((l, i) => i > at[0]! && l)
        // 後面空了一行，其他每一行都連在一起。
        const apart = !plain[at[0]! + 1] && !columnsLike(split[at[0]!]!) && at.slice(1).every((i, k, rest) => !k || i === rest[k - 1]! + 1)
        if ((!kept0.has(next) || apart) && next >= 0 && !(split[at[0]!]!.filter((v) => FIELD.test(v)).length * 2 >= split[at[0]!]!.length) && !(items > 0 && marked[at[0]!])) at.shift()
      }
      if (sizes.length > 1 && at.filter((i) => split[i]!.length === width).length < 2) continue
      // 「週五唱歌，要去的+1」是大家跟著 +1 的那一句。
      if (by === '數量' && at.length > 3 && /[，,、]|的$/.test(split[at[0]!]![0]!) && at.slice(1).every((i) => !/[，,、]|的$/.test(split[i]![0]!))) at.shift()
      const n = at.length, kept = new Set(at)
      if (n < (width > 2 && n === written && most > 1 ? 2 : 3) || n * 2 < written) continue
      const first = at[0]!, last = at.at(-1)!
      const between = split.flatMap((p, i) => (i > first && i < last && p.length && !kept.has(i) ? [i] : []))
      // 夾在中間的只能是組名，底下緊接著就是資料。
      const follows = (i: number) => { let k = i + 1; while (k < plain.length && !plain[k]) k++; return k < plain.length && fits(k) && k - i < 3 }
      const isGroup = (i: number) => plain[i]!.length < 20 && !SENTENCE.test(plain[i]!) && (!marked[i] || bare === plain && !/^[\d(（①-⑳]/.test(plain[i]!)) && (split[i]!.length < 2 && !/\s/.test(plain[i]!) || /^#|^[^：:]+[：:]/.test(plain[i]!)) && follows(i)
      if (!between.every(isGroup)) continue
      const full = at.map((i) => split[i]!)
      // 「高山茶 ： $450」用空格分，中間那一格只有符號。
      if (Array.from({ length: width }, (_, c) => full.every((r) => !r[c] || !/[\p{L}\p{N}]/u.test(r[c]!))).some(Boolean) && !full.some((r) => r.some((c) => /^[VvOoXx✓✗☑☐○×]$/.test(c)))) continue
      if (/空格/.test(by) && full.some((r) => r.some((c) => /^[→⇒=＝：:／/|｜>]+$/.test(c)))) continue
      if (full.some((r) => r.some((c) => c.length > 40 || SENTENCE.test(c) || !c && by.includes('空格')))) continue
      // 一句話裡也有逗號和空格：要有一欄是數字或日期、第一列像欄位名稱，或同樣的內容一再出現。
      if (strict && (width < 3 || sizes.length > 1 || full.length < 3 || !full[0]!.every((v) => labelLike(v) && !/\d/.test(v)) && !(width > 3 && new Set(at.map((i) => bare[i]!.split(COMMA).length)).size > 1))) continue
      const columns = Array.from({ length: width }, (_, c) => full.slice(1).map((r) => r[c] ?? '').filter(Boolean))
      const typed = columns.filter((c) => c.length > 1 && c.length * 2 >= n - 1 && (guessKind(c) !== 'text' || c.every((v) => /\d/.test(v)) || n > 4 && c.filter((v) => /^[$\d]/.test(v)).length >= c.length * 0.6)).length
      const names = full[0]!.every(labelLike) && full[0]!.filter((v) => FIELD.test(v)).length * 2 >= full[0]!.length
      const repeated = width > 2 && columns.some((c) => new Set(c).size < c.length)
      const chinese = full.every((r) => r.some((c) => /[\u4e00-\u9fff]/.test(c)))
      // 有編號的兩格，或分了組、「葷」「素」一再出現的兩格。
      const few = width === 2 && n > 3 && columns[1]!.length === n - 1 && new Set(columns[1]).size * 2 <= n
      const all2 = bare !== plain && at.every((i) => marked[i] || i === headLine)
      const listed = all2 && (!/空格/.test(by) || width === 2 && new Set(full.map((r) => r[1])).size < n) || width === 2 && (/[<→=：…]/.test(by) || few && chinese || by === '「-」' && n > 3 && n + 1 >= written)
      if (!typed && !names && !listed && !(repeated && chinese && sizes.length === 1) || sizes.length > 1 && !typed && !(all2 && !/空格/.test(by))) continue
      // 「黃金葛：每週澆水一次，耐陰」後面是一句說明，不再分開。
      if (by.startsWith('「：」與') && !typed) continue
      // 「12/29：林怡君、陳建宏」是同一格裡的兩個人。
      if (by === '「：」與「、」' && columns.slice(1).every((c) => guessKind(c) === 'text' && c.every((v) => /^[\u4e00-\u9fff]{2,4}$/.test(v)))) continue
      // 標題與結尾那兩行沒有分到不算少；為了一致而去掉頭尾的，最後才考慮。
      const score = Math.min(1, (n + 2) / written) * 10 - (main === all ? 0 : 3) + Math.min(typed, 2) + width * 0.4 - (sizes.length > 1 ? 1.5 : 0) - (mixed ? 0.1 : 0) + (strict ? 0.5 : 0) + (by === '「：」' || by === '數量' ? 0.3 : by === '「、」' ? -0.1 : 0)
      if (best && best.score >= score) continue

      // 第一組的組名在最上面，和標題長得一樣：要和其他組名同一種寫法。
      let up = first - 1
      while (up >= 0 && !plain[up]) up--
      const alike = (a: string, b: string) => KEYED.exec(a)?.[1] === KEYED.exec(b)?.[1] && a.startsWith('#') === b.startsWith('#')
      const own = up >= 0 && between.length > 0 && isGroup(up) && alike(plain[up]!, plain[between[0]!]!) && (/^#|[：:]/.test(plain[up]!) || !plain[up - 1] && between.every((i) => !plain[i - 1])
        // 「星期一」「星期三」、「第一車」「第二車」：長度一樣，寫法也一樣。
        || between.every((i) => plain[i]!.length === plain[up]!.length && plain[i]![0] === plain[up]![0] && (plain[i]![1] === plain[up]![1] || plain[i]!.at(-1) === plain[up]!.at(-1))) || [up, ...between].every((i) => DECOR.test(raw[i]!) || /[隊組區類班樓課部科系室店桌車]$/.test(plain[i]!) && plain[i]!.at(-1) === plain[up]!.at(-1))
        || /^[^\p{L}\p{N}\s]/u.test(plain[up]!) && between.every((i) => plain[i]![0] === plain[up]![0]))
      const above = own ? [up] : []
      const heads = [...above, ...between]
      let named = false
      const outer = raw.filter((l, i) => l && (i < first && !above.includes(i) || i > last)), before = plain.slice(0, above[0] ?? first).filter(Boolean)
      // 少一格的那幾行，直接往左靠會把金額放進數量。
      const whole = full.filter((r, k) => r.length === width && (k || full.length < 4)), short: string[] = [], unclear: number[] = []
      const profile = Array.from({ length: width }, (_, c) => whole.map((r) => r[c]!).filter(Boolean))
      const records0 = full.map((r, k) => {
        if (r.length === width) return r
        const found = r.length === width - 1 ? gapOf(r, profile, sizes.length > 1) : null
        if (!found) { unclear.push(k); return r }
        if (!found.sure) short.push(plain[at[k]!]!)
        return r.toSpliced(found.gap, 0, '')
      })
      const told = shortNotes(short, unclear.map((k) => plain[at[k]!]!))
      let records = records0.filter((_, k) => !unclear.includes(k))
      const lines = at.filter((_, k) => !unclear.includes(k))
      // 「x5」是 5 個。
      for (let c = 0; c < width; c++) if (records.every((r) => !r[c] || /^[x×*＊]\s*\d+$/i.test(r[c]!))) for (const r of records) if (r[c]) r[c] = r[c]!.replace(/^\D+/, '')
      if (heads.length) {
        const texts = heads.map((i) => plain[i]!.replace(/^#+\s*/, '').replace(DECOR, '').replace(/^【(.+)】$/, '$1').replace(/^[◆■●▪★☆◎▲▼※]\s*/, '').replace(/[：:]$/, '')), key = KEYED.exec(texts[0]!)?.[1], same = !!key && texts.every((v) => KEYED.exec(v)?.[1] === key)
        const groupOf = (i: number) => { const k = heads.findLastIndex((h) => h < i); return k < 0 ? '' : same ? KEYED.exec(texts[k]!)![2]! : texts[k]! }
        const headed = at[0]! < heads[0]!
        const header = [same ? key : '分組', ...headed ? records[0]! : records[0]!.map((_, c) => `欄位 ${c + 2}`)]
        records = [header, ...records.map((r, k) => [groupOf(lines[k]!), ...r]).slice(headed ? 1 : 0)]
      }
      // 「業績51,481 來客249」：名稱寫在每一格裡。
      if (!heads.length && records.length > 2) {
        const inner = records[0]!.map((_, c) => { const p = /^[\u4e00-\u9fff]{2,6}(?=[\d$-])/.exec(records[0]![c]!)?.[0]; return p && records.every((r) => r[c]!.startsWith(p) && /^[\d,.$-]+\D{0,3}$/.test(r[c]!.slice(p.length))) ? p : '' })
        if (inner.filter(Boolean).length > 1) { records = [inner.map((p, c) => p || `欄位 ${c + 1}`), ...records.map((r) => r.map((v, c) => v.slice(inner[c]!.length)))]; named = true }
      }
      // 第一列和下面每一列一樣都有數字，就不是欄位名稱。
      const unnamed = !names && (all2 && marked[at[0]!] || columns.some((c, i) => c.length > 1 && /\d/.test(full[0]![i] ?? '') && c.every((v) => /\d/.test(v))))
      best = { score, result: { rows: records, title: titleIn(before), ...heads.length || named ? { headed: true } : unnamed && { headed: false }, notes: [
        { text: `每一行已經用${by}分成 ${width} 欄。`, guess: 'split', undo: '不要分欄' },
        ...told, ...bare !== plain ? [{ text: '每一行最前面的編號或符號沒有放進資料。' }] : [], ...outside(outer),
      ] } }
      }
    }
  }
  return best?.result ?? null
}

/** 有編號的單欄清單，前後可以有標題與一句話。 */
function listed(lines: string[]): Lines | null {
  const written = lines.map((l) => l.trim()).filter(Boolean), marked = written.map((l) => NUMBERING.test(l))
  const first = marked.indexOf(true), last = marked.lastIndexOf(true)
  const inside = written.slice(first, last + 1)
  // 「主食」「熱菜」底下各有幾項。
  const heads = written.flatMap((l, i) => (!marked[i] && marked[i + 1] && l.length < 20 && !SENTENCE.test(l) ? [i] : []))
  if (inside.length > 2 && heads.length > 1 && heads[0] === first - 1 && written.slice(first, last + 1).every((_, i) => marked[first + i] || heads.includes(first + i))) {
    const nameAt = (i: number) => written[heads.findLast((h) => h < i)!]!.replace(/^#+\s*/, '').replace(DECOR, '').replace(/^【(.+)】$/, '$1').replace(/[：:]$/, '')
    const items = written.flatMap((l, i) => (marked[i] ? [[nameAt(i), l.replace(NUMBERING, '')]] : []))
    if (items.every(([, v]) => v!.length < 41 && !SENTENCE.test(v!) && !/[，；]/.test(v!))) return { rows: [['分組', '欄位 2'], ...items], headed: true, title: titleIn(written.slice(0, first - 1)), notes: [{ text: '每一行最前面的編號或符號沒有放進資料。', guess: 'split', undo: '照原樣' }, ...outside([...written.slice(0, first - 1), ...written.slice(last + 1)])] }
  }
  if (inside.length < 3 || marked.slice(first, last + 1).includes(false) || inside.length * 2 < written.length || inside.some((l) => l.length > 40 || SENTENCE.test(l) || /[，；]/.test(l))) return null
  const before = written.slice(0, first)
  return { rows: inside.map((l) => [l.replace(NUMBERING, '')]), title: titleIn(before), notes: [{ text: '每一行最前面的編號或符號沒有放進資料。', guess: 'split', undo: '照原樣' }, ...outside([...before, ...written.slice(last + 1)])] }
}

/** 用好幾個空格對齊的報表，位置由 tidy 來切。前後的信件內容不算。 */
function aligned(lines: string[]): Lines | null {
  lines = lines.map((l) => l.replace(/^(\s*[^\s：:]{1,8}[：:])\s{2,}(\S+)$/, '$1$2'))
  const gaps = lines.map((l) => l.trim().match(/\S\s{2,}(?=\S)/g)?.length ?? 0)
  const signs = lines.map((l) => l.trim().split(/\s{2,}/).every((c) => /[：:]$/.test(c)))
  const at = gaps.flatMap((g, i) => (g > 1 && !signs[i] ? [i] : []))
  // 打勾的表格，大部分的列只有兩格。
  const loose = gaps.flatMap((g, i) => (g > 0 && !signs[i] ? [i] : []))
  // 每一行前面都有編號的，是接龍。
  if (at.length < 2 || loose.length < 3 || loose.filter((i) => NUMBERING.test(lines[i]!)).length * 2 > loose.length) return null
  // 「INVR210    庫存收發月報表    頁次:   1」是報表的抬頭。
  while (at.length > 3 && /[：:]/.test(lines[at[0]!]!) && at[1]! - at[0]! > 1) at.shift()
  let [first, last] = [at[0]!, at.at(-1)!]
  // 「合計      5,300」只有兩格，上面畫的線也算報表的一部分。
  while (last + 1 < lines.length && (gaps[last + 1] === 1 || RULE.test(lines[last + 1]!)) && !signs[last + 1]) last++
  while (first > 0 && RULE.test(lines[first - 1]!)) first--
  // 兩層欄位名稱的上面一層，和寫在欄位名稱上面的「部門：製一課」。
  if (first > 0 && gaps[first - 1]! > 0 && /^\s/.test(lines[first - 1]!)) first--
  const label = KEYED.exec(lines[first - 1]?.trim() ?? '')?.[1]
  if (label && lines.slice(first, last).some((l) => KEYED.exec(l.trim())?.[1] === label && l.trim() !== lines[first - 1]!.trim())) first--
  // 每一頁都重印一次的抬頭，只有頁次不同。
  const same = (l: string) => l.trim().replace(/\d+/g, '#').replace(/\s+/g, ' '), printed = new Set(lines.slice(0, first).filter((l) => l.trim() && !RULE.test(l)).map(same))
  const inside = lines.slice(first, last + 1).filter((l) => !printed.has(same(l)))
  const body = inside.filter((l) => l.trim() && !RULE.test(l) && !/^[-=\s]+$/.test(l))
  if ((at.length < 3 ? 0 : at.length * 2) < body.length && loose.filter((i) => i >= first && i <= last).length < body.length * 0.9) return null
  const written = (list: string[]) => list.map((l) => l.trim()).filter(Boolean)
  const before = written([...lines.slice(0, first), ...lines.slice(first, last + 1).filter((l) => printed.has(same(l)))]), drawn = [...new Set(written(inside).filter((l) => RULE.test(l) || /^[-=\s]+$/.test(l)))]
  const notes = outside([...before, ...written(lines.slice(last + 1)), ...drawn]), title = titleIn(before)
  // 每一列都一樣多格時，不用看位置。
  const cells = inside.map((l) => (RULE.test(l) || /^[-=\s]+$/.test(l) ? [] : l.trim().split(/\s{2,}/))).filter((c) => c.length && c[0])
  if (cells.length > 2 && cells.every((c) => c.length === cells[0]!.length)) return { rows: cells, title, notes: [...notes] }
  // 位置對不齊時，看大多數的列有幾格；「小計      157,000」的數字靠右。
  const count = (n: number) => cells.filter((c) => c.length === n).length
  const size = cells.map((c) => c.length).toSorted((a, b) => count(b) - count(a))[0] ?? 0
  if (size > 2 && count(size) * 2 > cells.length && cells.every((c) => c.length <= size) && byPosition(inside)?.[0]?.length !== size) {
    const groups = cells.filter((c) => c.length === 1 && !RULE.test(c[0]!))
    // 組名夾在中間、又沒有欄位名稱時，由 delimited 補上組名那一欄。
    if (groups.length > 1 && cells.every((c) => c.length === size || c.length === 1) && groups.every((g) => KEYED.exec(g[0]!)?.[1] === KEYED.exec(groups[0]![0]!)?.[1]) && KEYED.test(groups[0]![0]!)) return null
    // 「小計      157,000」的數字靠右；其他少一格的列，看內容像哪一欄。
    const whole = cells.filter((c, i) => i && c.length === size), profile = Array.from({ length: size }, (_, i) => whole.map((c) => c[i]!))
    const short: string[] = [], unclear: string[] = []
    const rows = cells.flatMap((c) => {
      if (c.length === size) return [c]
      if (c.length === 1) return [[c[0]!, ...Array<string>(size - 1).fill('')]]
      if (/[計总總]$|^(合|小|總)\s*計/.test(c[0]!)) return [[c[0]!, ...Array<string>(size - c.length).fill(''), ...c.slice(1)]]
      const found = c.length === size - 1 ? gapOf(c, profile, false) : null
      if (!found) { unclear.push(c.join(' ')); return [] }
      if (!found.sure) short.push(c.join(' '))
      return [c.toSpliced(found.gap, 0, '')]
    })
    return { rows, notes: [...notes, ...shortNotes(short, unclear)], title }
  }
  return { rows: inside.map((l) => [l]), notes: outside([...before, ...written(lines.slice(last + 1))]), title }
}

/** 「1 丁宇翔    5 余欣妍」：左右兩半是同一份名單，先讀完左邊再讀右邊。 */
function halves(lines: string[]): string[] {
  const parts = lines.map((l) => l.trim().split(/\s{3,}/))
  const at = parts.flatMap((p, i) => (p.length > 1 && p.every((c) => /^\d{1,3}[.、]?\s\S+$/.test(c)) ? [i] : []))
  if (at.length < 3 || at.at(-1)! - at[0]! >= at.length + 1 || lines.slice(at[0], at.at(-1)).some((l, i) => l.trim() && !at.includes(at[0]! + i))) return lines
  const size = Math.max(...at.map((i) => parts[i]!.length))
  // 最後一列可能只剩左邊。
  const tail = parts[at.at(-1)! + 1]
  if (tail?.length === 1 && /^\d{1,3}[.、]?\s\S+$/.test(tail[0]!)) at.push(at.at(-1)! + 1)
  return [...lines.slice(0, at[0]), ...Array.from({ length: size }, (_, c) => at.flatMap((i) => parts[i]![c] ?? [])).flat(), ...lines.slice(at.at(-1)! + 1)]
}

export function readText(text: string): Lines | null {
  // 回信時每一行前面的 >。
  const quoted = text.split('\n').filter((l) => l.trim())
  if (quoted.length > 1 && quoted.every((l) => /^\s*>/.test(l))) text = text.replace(/^\s*>+ ?/gm, '')
  const lines = halves(text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.replace(/(?<!\*)\*\*(?!\*)([^*]+)\*\*(?!\*)/g, '$1').trimEnd()))
  const found = piped(lines) ?? aligned(lines) ?? chat(lines)
  if (found) return found
  const rows = delimited(lines)
  // 每一行都是「名稱：內容」時，可能是一筆，也可能是一份兩欄的清單。
  const record = labelled(lines)
  // 「王小姐：菠蘿x2」「星期一：小明」不是欄位名稱。
  const fields = record?.rows[0]!.filter((n) => /(名|名稱|號|日|人|型|價|額|量|址|式|者|位|期|別|間|目|明|註|箱|話|機|格|單位|部門|類|mail|地|限|數)$/i.test(n)).length ?? 0
  if (record && !(rows && record.rows.length === 2 && (fields * 3 < record.rows[0]!.length || lines.filter((l) => NUMBERING.test(l)).length * 2 > lines.length || rows.rows[0]!.length > 2 || /^[-•●・▪◆*＊]\s/m.test(text) || guessKind(record.rows[1]!) !== 'text' || record.rows[1]!.every((v) => /^[\d\-+()#., $]+\S{0,3}$/.test(v))))) return record
  const blocks = lines.join('\n').trim().split(/\n\s*\n/).length
  return (blocks > 1 ? stackedCells(lines) ?? rows : rows ?? stackedCells(lines)) ?? listed(lines)
}
