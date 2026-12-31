import { loose, sound } from '../row/sound.ts'

/**
 * 聽懂一句修改資料的話，例如「驗證延到下週五」。語音只是代替鍵盤，所以不用模型：
 * 只做聽到的，名稱、欄位與選項都要是這張表裡真的有的；聽不準就說出來，不猜、不補。
 * 甘特圖、表格、單筆資料與表單共用；說話和打字走同一條路。
 */
export interface SayItem { id: string; name: string; start?: string; /** 包含這一天。 */ end?: string; /** 分得出是哪一筆的其他字，例如負責人；「小陳的驗證」用得到。 */ tags?: string[] }
export interface SayField { name: string; kind: 'text' | 'number' | 'date' | 'checkbox' | 'select'; options?: string[] }
export interface SayContext {
  today: string
  items: SayItem[]
  fields?: SayField[]
  /** 正選著的那一筆，「這個延三天」說的就是它。 */
  focus?: string
  /** 這種畫面有沒有開始與結束；沒有時「延後三天」這類的話不能用。 */
  dates?: boolean
  /** 這裡只看得到一部分的資料，找不到時要說可能在別頁。 */
  partial?: boolean
  /** 問過是哪一筆之後的回答：聽到的字 → 選的那一筆。 */
  picks?: Record<string, string>
}
export interface SayChange {
  id: string
  start?: string
  end?: string
  values?: Record<string, string | boolean | null>
  /** 同一句話的另一種意思，改完後按一下就換過去。 */
  other?: { text: string; start: string; end: string }
}
export type Said =
  | { kind: 'undo' }
  | { kind: 'change'; changes: SayChange[]; /** 沒有用到的話。 */ unused: string[] }
  | { kind: 'which'; word: string; ids: string[] }
  | { kind: 'none'; why: string }

/** 修改紀錄上寫的；金鑰的名稱前後不會有空白，所以不會混在一起。 */
export const SPOKEN_VIA = ' 用說的改'
/** 一句話最長幾秒。 */
export const VOICE_SECONDS = 30
const DAY = 86_400_000
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`)
const iso = (at: number) => new Date(at).toISOString().slice(0, 10)
export const addDays = (day: string, n: number) => iso(ms(day) + n * DAY)
const gap = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY)
/** 1 月 31 日加一個月是 2 月底，不會跑到 3 月。 */
const addMonths = (day: string, n: number) => {
  const d = new Date(ms(day)), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate()
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)))
}
const addWorkdays = (day: string, n: number) => {
  let at = day
  for (let left = Math.abs(n); left > 0;) { at = addDays(at, Math.sign(n)); if (![0, 6].includes(new Date(ms(at)).getUTCDay())) left-- }
  return at
}

// ---- 數字 ----

const N = '(?:\\d{1,4}|[一二兩三四五六七八九十廿]{1,4})'
const digit = (c: string) => (c === '兩' ? 2 : '零一二三四五六七八九'.indexOf(c))
const number = (raw: string): number => {
  if (/^\d+$/.test(raw)) return Number(raw)
  const m = /^(?:([二兩三四五六七八九])?(十)|(廿))?([一二兩三四五六七八九])?$/.exec(raw)
  if (!m || !raw) return NaN
  return (m[3] ? 20 : m[2] ? (m[1] ? digit(m[1]) : 1) * 10 : 0) + (m[4] ? digit(m[4]) : 0)
}

// ---- 聽錯的字 ----

/** 指令裡會用到的說法；同音的錯字先換回來。表格裡的名稱不會被換掉。 */
const WORDS = ['延到', '延後', '延長', '延遲', '順延', '往後', '往前', '提前', '提早', '改到', '改成', '改為', '改給', '換成', '移到', '挪到', '拉到', '縮短', '禮拜', '星期', '下週', '這週', '月底', '開始', '結束', '完成', '復原', '還原', '今天', '明天', '後天', '工作天', '負責人']
const spoken = (text: string, near: boolean) => [...text].map((c) => (near ? loose(sound(c)) : sound(c)))
const WORD_SOUNDS = WORDS.map((w) => ({ w, s: spoken(w, true).join(' ') }))
const mend = (text: string) => {
  const chars = [...text], s = spoken(text, true)
  for (let i = 0; i < chars.length; i++) for (const { w, s: want } of WORD_SOUNDS) {
    const n = [...w].length, now = chars.slice(i, i + n)
    if (now.join('') === w || now.length < n || !now.every((c) => /[\u4e00-\u9fff]/.test(c)) || s.slice(i, i + n).join(' ') !== want) continue
    // 「七天」「四十」這類數字不換，數字聽錯要讓人看得到。
    if (now.some((c) => /[一二兩三四五六七八九十]/.test(c))) continue
    chars.splice(i, n, ...w); s.splice(i, n, ...spoken(w, true))
  }
  return chars.join('').replace(/周|星期|禮拜/g, '週').replace(/個週/g, '週').replace(new RegExp(`(月${N})[好浩昊耗]`, 'g'), '$1號')
}

/** 用不到的口頭禪與客套話。 */
const FILLER = /^(?:呃|嗯|啊|喔|欸|诶|那|就|就是|然後|所以|好|OK|ok|對|麻煩|請|幫我|幫忙|可以|可不可以|能不能|我要|我想|把|將|的|了|吧|啦|嘛|先|也|都|再|會|要|應該|這樣|的話|時間|日期|時程|工作|任務|這件|那件|一下|\s|[，。、,.!！:：「」~])+/
const FILLER_END = /(?:呃|嗯|啊|喔|欸|诶|那個|就是|然後|的|了|吧|啦|嘛|先|也|都|再|會|要|應該|時間|日期|時程|可以|一下|給我|\s|[，。、,.!！:：「」~])+$/
const trim = (text: string) => { let s = text; for (let was = ''; was !== s;) { was = s; s = s.replace(FILLER, '').replace(FILLER_END, '') } return s }

/** 還在討論，不是決定。 */
const TALKING = /要不要|是不是|會不會|該不該|如果|假如|假設|萬一|要是|考慮|可能|也許|或許|搞不好|好像|先不要|不要改|先別|不用改|再討論|再看看|再說|再想|還沒決定|不確定|怎麼樣|好不好|行不行|嗎|呢|[?？]|來不來得及|為什麼|誰說/
const ASKING = /幫我|麻煩|(?:^|[，。\s])請/
/** 說錯了自己改口，後面說的才算。 */
const CORRECT = /(?:啊|呃|欸)?(?:不對不對|不對|不是啦|不是|沒有啦|說錯了?|講錯了?|更正|我是說|應該是說)[，,\s]*/
const UNDO = /^(?:復原|還原|取消剛[剛才]的?|改回來|改回去|回到剛[剛才]|剛[剛才]的?(?:不算|取消|復原))$/

// ---- 日期 ----

/** 沒有說哪一年時，選離 near 最近的那一年。 */
const nearest = (near: string, make: (year: number) => number) => {
  const y = Number(near.slice(0, 4))
  return iso([y - 1, y, y + 1].map(make).toSorted((a, b) => Math.abs(a - ms(near)) - Math.abs(b - ms(near)))[0]!)
}
const real = (y: number, m: number, d: number) => { const at = new Date(Date.UTC(y, m - 1, d)); return at.getUTCMonth() === m - 1 && at.getUTCDate() === d }

const DATE = [
  `20\\d\\d\\s*[-/.年]\\s*\\d{1,2}\\s*[-/.月]\\s*\\d{1,2}\\s*[日號]?`,
  `(?:今年|明年|去年)?${N}\\s*(?:月|/)\\s*${N}\\s*[日號]?(?!\\s*(?:天|月|週))`, `(?:今年|明年)?${N}\\s*月\\s*底`,
  `(?:下下|下|這|本|上)個?月\\s*(?:底|${N}\\s*[日號])`, '月底', '(?:今|明)年底|年底',
  '(?:下下|下|這|本|上)?週[一二三四五六日天1-7]', '大後天|今天|明天|後天', `${N}\\s*(?:天|週|個月)(?:之後|以後|後)`, `${N}\\s*[日號]`,
].join('|')

/** near 是這件事現在的日期；toward 是往後（1）、往前（-1）或不知道（0）。回傳 null 是沒有這一天。 */
function readDate(raw: string, today: string, near: string, toward: -1 | 0 | 1): string | null {
  const s = raw.replace(/\s/g, ''), [Y, M] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  const end = (y: number, m: number) => iso(Date.UTC(y, m, 0))
  const step: Record<string, number> = { 下下: 2, 下: 1, 這: 0, 本: 0, 上: -1 }
  let m = /^(20\d\d)\D(\d{1,2})\D(\d{1,2})\D?$/.exec(s)
  if (m) return real(+m[1]!, +m[2]!, +m[3]!) ? iso(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) : null
  if ((m = new RegExp(`^(今年|明年|去年)?(${N})[月/](${N}|底)[日號]?$`).exec(s))) {
    const month = number(m[2]!), year = m[1] && Y + { 今年: 0, 明年: 1, 去年: -1 }[m[1]]!
    if (!(month >= 1 && month <= 12)) return null
    if (m[3] === '底') return year ? end(year, month) : nearest(near, (y) => Date.UTC(y, month, 0))
    const day = number(m[3]!)
    // 2 月 29 日先看是哪一年。
    if (!(day >= 1 && day <= 31) || !real(2024, month, day)) return null
    const found = year ? iso(Date.UTC(year, month - 1, day)) : nearest(near, (y) => Date.UTC(y, month - 1, day))
    return Number(found.slice(5, 7)) === month ? found : null
  }
  if ((m = new RegExp(`^(下下|下|這|本|上)個?月(底|${N}[日號])$`).exec(s))) {
    const first = new Date(Date.UTC(Y, M - 1 + step[m[1]!]!, 1)), [y, mo] = [first.getUTCFullYear(), first.getUTCMonth() + 1]
    if (m[2] === '底') return end(y, mo)
    const day = number(m[2]!.slice(0, -1))
    return real(y, mo, day) ? iso(Date.UTC(y, mo - 1, day)) : null
  }
  if (s === '月底') return end(Y, M)
  if (s.endsWith('年底')) return `${Y + (s[0] === '明' ? 1 : 0)}-12-31`
  if ((m = /^(下下|下|這|本|上)?週([一二三四五六日天1-7])$/.exec(s))) {
    const i = /\d/.test(m[2]!) ? Number(m[2]) - 1 : Math.min('一二三四五六日天'.indexOf(m[2]!), 6)
    const now = (new Date(ms(today)).getUTCDay() + 6) % 7
    // 只說「週五」就是接下來的那一個。
    return m[1] ? addDays(today, i - now + step[m[1]]! * 7) : addDays(today, (i - now + 7) % 7)
  }
  if ((m = /^(大後|今|明|後)天$/.exec(s))) return addDays(today, { 今: 0, 明: 1, 後: 2, 大後: 3 }[m[1]!]!)
  if ((m = new RegExp(`^(${N})(天|週|個月)`).exec(s))) return m[2] === '個月' ? addMonths(today, number(m[1]!)) : addDays(today, number(m[1]!) * (m[2] === '週' ? 7 : 1))
  if ((m = new RegExp(`^(${N})[日號]$`).exec(s))) {
    // 只說「20 號」：延後就找它後面的第一個 20 號，提前就找前面的。
    const day = number(m[1]!), [y, mo] = [Number(near.slice(0, 4)), Number(near.slice(5, 7))]
    const list = [-2, -1, 0, 1, 2].flatMap((k) => { const f = new Date(Date.UTC(y, mo - 1 + k, 1)); return real(f.getUTCFullYear(), f.getUTCMonth() + 1, day) ? [iso(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), day))] : [] })
    const fit = toward > 0 ? list.filter((d) => d > near) : toward < 0 ? list.filter((d) => d < near).toReversed() : list.toSorted((a, b) => Math.abs(gap(near, a)) - Math.abs(gap(near, b)))
    return fit[0] ?? null
  }
  return null
}

// ---- 指令 ----

const LATER = '延後|往後延|往後推|往後移|往後挪|往後|後延|順延|推遲|延遲|延長|延|晚|delay', EARLIER = '提前|提早|往前移|往前拉|往前挪|往前|早'
const LONG = `(?<n>半|${N})\\s*(?<unit>個工作天|工作天|天|日(?!\\s*[到至])|週|個月)(?!\\s*(?:之?後|以後))`
const MARK = '\\s*(?:就|才|再|會|要)*\\s*(?<mark>開始|開工|完成|結束|做完|結案|截止)?'
const RULES: [kind: 'by' | 'long' | 'more' | 'span' | 'to' | 'at' | 'set', re: string][] = [
  ['more', `(?<verb>延長|多做|多加|再加|多|縮短|少做|少)(?:了)?\\s*${LONG}`],
  ['by', `(?<verb>${LATER}|${EARLIER})(?:個|了)?\\s*${LONG}(?:\\s*(?:再|才)?(?:開始|完成|結束))?`],
  ['span', `(?:改到|改成|改為|移到|挪到|排在|從)?\\s*(?<a>${DATE})\\s*(?:開始)?\\s*(?:到|至|~)\\s*(?<b>${DATE})`],
  ['to', `(?<verb>延後到|往後延到|順延到|推遲到|延到|提前到|提早到|往前拉到|拉到|改到|改在|改成|改為|移到|挪到|搬到|排到|排在|換到|要到|做到|到)\\s*(?<a>${DATE})${MARK}`],
  ['long', `(?:改成|改為|只)?\\s*(?:做|要做|需要|縮短成|縮短到|延長到|延長成|改成|改為)\\s*${LONG}`],
  ['at', `(?<pre>開始日?|完成日?|結束日?)?\\s*(?:從|在|是|改成|改到)?\\s*(?<a>${DATE})${MARK}`],
  ['set', '(?<verb>改成|改為|換成|設成|設為|改給|交給|換給|換|填|寫)\\s*(?<value>[^，。；,;]+)'],
]
const COMMAND = RULES.map(([kind, re]) => [kind, new RegExp(re, 'iu')] as const)

// ---- 找是哪一筆 ----

interface Match { ids: string[]; /** 完全沒有多出來的字。 */ whole: boolean }
const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\-_.()（）「」/]/g, '')
/** 由準到不準一層一層看，只要有一層對得上就不再往下；同一層有好幾個就是分不出來。 */
export function findItems(said: string, items: SayItem[]): Match | null {
  const want = plain(said)
  if (!want) return null
  const names = items.map((item) => ({ item, name: plain(item.name) })).filter((n) => n.name)
  const longest = (list: typeof names) => { const most = Math.max(...list.map((n) => n.name.length)); return list.filter((n) => n.name.length === most) }
  const near = (s: string) => ` ${spoken(s, true).join(' ')} `, exact = (s: string) => ` ${spoken(s, false).join(' ')} `
  const layers: [(name: string) => boolean, whole: boolean, most: boolean][] = [
    [(n) => n === want, true, false],
    [(n) => exact(n) === exact(want), true, false],
    [(n) => near(n) === near(want), true, false],
    // 說了一部分：「驗證」是「系統驗證」。
    [(n) => want.length > 1 && n.includes(want), true, false],
    [(n) => want.length > 1 && near(n).includes(near(want)), true, false],
    // 名稱前後還有別的字：「北斗的驗證」。
    [(n) => n.length > 1 && near(want).includes(near(n)), false, true],
    // 少聽或多聽一個字。
    [(n) => n.length > 2 && want.length > 2 && off(spoken(n, true), spoken(want, true)) <= (Math.min(n.length, want.length) > 5 ? 2 : 1), true, false],
  ]
  for (const [fits, whole, most] of layers) { const hit = names.filter((n) => fits(n.name)); if (hit.length) return { ids: (most ? longest(hit) : hit).map((n) => n.item.id), whole } }
  return null
}
/** 「怡君的驗證」：先看是誰的，再從他的裡面找。 */
export function findTagged(said: string, items: SayItem[]): Match | null {
  const at = said.lastIndexOf('的')
  if (at < 2) return null
  const who = spoken(plain(said.slice(0, at)), true).join(' ')
  const theirs = items.filter((i) => i.tags?.some((t) => { const tag = spoken(plain(t), true); return tag.join(' ') === who || tag.length > 2 && tag.slice(1).join(' ') === who }))
  return theirs.length ? findItems(said.slice(at + 1), theirs) : null
}
/** 兩段話差幾個音。 */
const off = (a: string[], b: string[]) => {
  let row = b.map((_, i) => i + 1)
  a.forEach((x, i) => { let left = i + 1, up = i; row = row.map((above, j) => { const v = Math.min(above + 1, left + 1, up + (x === b[j] ? 0 : 1)); up = above; left = v; return v }) })
  return row.at(-1) ?? a.length
}
const optionFor = (said: string, options: string[]) => { const hit = findItems(said, options.map((o) => ({ id: o, name: o }))); return hit?.whole ? hit.ids : [] }

export function understand(text: string, on: SayContext): Said {
  const none = (why: string): Said => ({ kind: 'none', why })
  const { items, fields = [], today, picks = {} } = on
  // 名稱、欄位與選項裡的字先收起來，裡面剛好有「開始」「可能」也不會被當成指令。
  const names = [...new Set([...items.map((i) => i.name), ...fields.flatMap((f) => [f.name, ...f.options ?? []])])].map((n) => n.normalize('NFKC').trim()).filter((n) => n.length > 1).toSorted((a, b) => b.length - a.length).slice(0, 6000)
  const hide = (s: string) => names.reduce((t, n, i) => t.replaceAll(n, String.fromCharCode(0xe000 + i)), s)
  const show = (s: string) => s.replace(/[\ue000-\uf8ff]/g, (c) => names[c.charCodeAt(0) - 0xe000] ?? '')
  let rest = mend(hide(text.normalize('NFKC').replaceAll(',', '，').replaceAll(';', '；').trim()))
  if (!trim(rest)) return none('沒有聽到內容。')
  if (UNDO.test(trim(rest))) return { kind: 'undo' }
  if (TALKING.test(rest.replace(ASKING.test(rest) ? /可不可以|能不能|好嗎|嗎|[?？]/g : /(?!)/, ''))) return none('聽起來還在討論，沒有改。')

  const changes = new Map<string, SayChange>(), unused: string[] = []
  let last: string[] = on.focus ? [on.focus] : [], fixing = false, verb = ''
  const now = (id: string) => { const item = items.find((i) => i.id === id)!, c = changes.get(id); return { start: c?.start ?? item.start, end: c?.end ?? item.end ?? item.start } }

  while (rest) {
    // 最早出現的指令；同一個位置時，排在前面的規則先用。
    const found = COMMAND.flatMap(([kind, re]) => { const m = re.exec(rest); return m ? [{ kind, m }] : [] }).toSorted((a, b) => a.m.index - b.m.index)[0]
    if (!found) { const left = trim(rest); // 緊接在指令後面、沒有停頓的話，多半在說別的事：「客戶延後三天付款」。
      if (left && changes.size && trim(rest.split(/[，。；]/)[0]!)) return none(`聽不懂「${show(left)}」，所以沒有改。`)
      if (left) unused.push(show(left)); break }
    const { kind, m } = found, g = m.groups ?? {}
    let before = rest.slice(0, m.index)
    const tail = rest.slice(m.index + m[0].length)

    // 改口：前一個指令不算，沿用同一件事。
    const wrong = changes.size > 0 && CORRECT.exec(before)
    fixing = !!wrong
    if (wrong) before = before.slice(wrong.index + wrong[0].length)
    else if (CORRECT.test(before)) before = before.split(CORRECT).at(-1)!

    // 「延到三號，不是，五號」：改口只說日期時，動作照前面說的。
    if (g.verb) verb = g.verb
    else if (fixing && kind === 'at' && !g.mark && !g.pre) g.verb = verb

    // 逗號前面的是別的話；「驗證，延到下週五」的例外：逗號後面沒有說是哪一件。
    const parts = before.split(/[，。；]/), own = trim(parts.at(-1)!)
    const subject = own || trim(parts.at(-2) ?? '')
    for (const p of parts.slice(0, own ? -1 : -2)) if (trim(p)) unused.push(show(trim(p)))

    // 說了哪個欄位。
    let said = show(subject), field = fields.find((f) => said.endsWith(f.name))
    if (field) said = trim(said.slice(0, -field.name.length))
    else if (kind === 'set') { field = fields.find((f) => said.length >= f.name.length && spoken(said.slice(-f.name.length), true).join() === spoken(f.name, true).join()); if (field) said = trim(said.slice(0, -field.name.length)) }

    let ids: string[]
    if (!said || /^(?:這|那)(?:個|件|條|一件|一條|一筆|筆)?$|^它$/.test(said)) {
      if (!last.length) return none('沒有聽到是哪一件。先點那一條再說，或說出名稱。')
      ids = last
    } else {
      const one = (s: string): string[] | Said => {
        const picked = picks[s]
        if (picked !== undefined) return [picked]
        const bare = trim(s.replace(/(?:那|這)(?:個|件|邊|一個)|的?部分/g, '')) || s
        const hit = findItems(bare, items) ?? findTagged(bare, items)
        if (!hit) return none(`找不到「${s}」。${on.partial ? '這裡只列出一部分，先搜尋再說。' : ''}`)
        // 名稱旁邊還有聽不懂的字，不能當作聽準了。
        const sure = hit.whole || leftover(bare, items.find((i) => i.id === hit.ids[0])!)
        return hit.ids.length === 1 && sure ? hit.ids : { kind: 'which', word: s, ids: hit.ids.slice(0, 6) }
      }
      const whole = one(said)
      if (Array.isArray(whole)) ids = whole
      else {
        // 「設計和測試都延三天」
        const several = said.split(/和|跟|與|、|還有|以及/).map(trim).filter(Boolean).map(one)
        if (several.length < 2) return whole
        const stuck = several.find((s) => !Array.isArray(s))
        if (stuck) return stuck as Said
        ids = [...new Set(several.flat() as string[])]
      }
    }
    last = ids

    for (const id of ids) {
      if (fixing) changes.delete(id)
      const change: SayChange = { ...changes.get(id), id }
      const title = `「${items.find((i) => i.id === id)?.name ?? ''}」`
      if (kind === 'set' || (field && field.kind !== 'date' && kind !== 'by')) {
        const value = trim(show((g.value ?? m[0].replace(/^(?:改成|改為|到)/, '')).trim())) || show(g.value ?? '').trim()
        const read = valueOf(value, field, fields, today)
        if (typeof read === 'string') return none(read)
        if (change.values && read.name in change.values && change.values[read.name] !== read.value && !fixing) return none(`聽到兩個不同的「${read.name}」，不知道要用哪一個。`)
        change.values = { ...change.values, [read.name]: read.value }
      } else if (field) {
        const day = g.a ? readDate(g.a, today, today, 0) : null
        if (!day || g.b) return none(`聽不懂「${field.name}」要改成哪一天。`)
        change.values = { ...change.values, [field.name]: day }
      } else {
        const at = now(id)
        if (!on.dates) return none('請說出要改哪個欄位。')
        if (!at.start || !at.end) { if (kind === 'by' || kind === 'more' || kind === 'long') return none(`${title}還沒有日期，請說從哪天到哪天。`) }
        if (changes.has(id) && !fixing && (change.start ?? change.end)) return none(`${title}聽到兩個不同的時間，不知道要用哪一個。`)
        const problem = move(change, kind, g, at.start ?? today, at.end ?? today, today)
        if (problem) return none(`${title}${problem}`)
      }
      changes.set(id, change)
    }
    rest = tail
  }
  if (!changes.size) return none('沒有聽到要改什麼。')
  // 「兩三天」這種話只讀到一半，不能只改一半。
  const odd = unused.find((u) => /[一二兩三四五六七八九十\d]\s*(?:天|週|月|號|日|個)|延|提前|改|往[前後]|週/.test(u))
  if (odd) return none(`聽不懂「${odd}」，所以都沒有改。`)
  return { kind: 'change', changes: [...changes.values()], unused }
}

/** 名稱以外剩下的字，是不是都說得通（負責人、類別這些分得出是哪一筆的字）。 */
const leftover = (said: string, item: SayItem) => {
  const s = spoken(plain(said), true), n = spoken(plain(item.name), true), at = s.findIndex((_, i) => n.every((x, k) => s[i + k] === x))
  if (at < 0) return false
  const chars = [...plain(said)], left = trim([...chars.slice(0, at), ...chars.slice(at + n.length)].join(''))
  return !left || !!item.tags?.some((t) => { const [a, b] = [spoken(plain(t), true).join(' '), spoken(left.replace(/^小|^阿|的$/g, ''), true).join(' ')]; return !!b && a.includes(b) })
}

function move(change: SayChange, kind: string, g: Record<string, string | undefined>, start: string, end: string, today: string): string | null {
  const days = gap(start, end), n = g.n === '半' ? NaN : number(g.n ?? '')
  if (g.n !== undefined && !(n > 0)) return '：聽不清楚是幾天，請再說一次。'
  const add = (day: string, by: number) => (/工作天/.test(g.unit!) ? addWorkdays(day, by) : g.unit === '個月' ? addMonths(day, by) : addDays(day, by * (g.unit === '週' ? 7 : 1)))
  if (kind === 'by') {
    const by = new RegExp(`^(?:${EARLIER})$`).test(g.verb!) ? -n : n
    // 工作天與月份照完成日算，做幾天不變。
    const last = add(end, by)
    change.end = last; change.start = addDays(last, -days)
    return null
  }
  if (kind === 'more' || kind === 'long') {
    const less = /縮短|少/.test(g.verb ?? '')
    const last = kind === 'long' ? addDays(add(start, n), g.unit === '個月' || g.unit !== '天' && g.unit !== '日' && g.unit !== '週' ? 0 : -1) : add(end, less ? -n : n)
    if (last < start) return `只有 ${days + 1} 天，不能縮短這麼多。`
    change.start = start; change.end = last
    return null
  }
  const verb = g.verb ?? '', toward = /延|後|推遲/.test(verb) ? 1 : /前|早/.test(verb) ? -1 : 0
  const begins = /開始|開工/.test(`${g.mark ?? ''}${g.pre ?? ''}`), ends = /完成|結束|做完|結案|截止/.test(`${g.mark ?? ''}${g.pre ?? ''}`)
  const day = readDate(g.a!, today, begins ? start : end, toward)
  if (!day) return `：沒有「${g.a}」這一天。`
  if (kind === 'span') {
    const last = readDate(g.b!, today, day, 1)
    if (!last) return `：沒有「${g.b}」這一天。`
    if (last < day) return '：結束比開始還早，請再說一次。'
    change.start = day; change.end = last
    return null
  }
  const whole = { start: day, end: addDays(day, days) }, tail = { start: addDays(day, -days), end: day }
  if (begins) Object.assign(change, whole)
  else if (toward || ends || /^(?:到|要到|做到|拉到)$/.test(verb)) {
    if (toward > 0 && day <= end) return `現在是到 ${say(end)}，${say(day)} 沒有比較晚，所以沒有改。`
    if (toward < 0 && day >= end) return `現在是到 ${say(end)}，${say(day)} 沒有比較早，所以沒有改。`
    // 只動說到的完成日；要整段一起移的，改完按一下。
    if (day < start) Object.assign(change, tail)
    else { change.start = start; change.end = day; if (days && tail.start !== start) change.other = { text: '整段一起移', ...tail } }
  } else {
    Object.assign(change, whole)
    if (days && day >= start) change.other = { text: '只改完成日', start, end: day }
  }
  return null
}
/** 1/8（週五） */
export const say = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}（週${'日一二三四五六'[new Date(ms(day)).getUTCDay()]}）`

function valueOf(raw: string, field: SayField | undefined, fields: SayField[], today: string): { name: string; value: string | boolean | null } | string {
  if (!raw) return '沒有聽到要改成什麼。'
  if (!field) {
    // 沒說欄位時，內容剛好是某一欄的選項才算。
    const hits = fields.flatMap((f) => (f.options ? optionFor(raw, f.options).map((value) => ({ name: f.name, value })) : []))
    if (hits.length === 1) return hits[0]!
    return hits.length ? `「${raw}」有好幾種可能：${hits.map((h) => `${h.name}的「${h.value}」`).join('、')}。請連欄位一起說。` : `聽不懂「${raw}」是哪一欄的內容，請連欄位一起說。`
  }
  const { name, kind } = field
  if (/^(?:空白|清空|清掉)$/.test(raw)) return { name, value: null }
  if (kind === 'select') {
    const hits = optionFor(raw, field.options ?? [])
    return hits.length === 1 ? { name, value: hits[0]! } : hits.length ? `「${name}」有好幾個像「${raw}」的：${hits.join('、')}。` : `「${name}」沒有「${raw}」這個選項。`
  }
  if (kind === 'checkbox') return /^(?:是|有|勾|打勾|勾選|對)$/.test(raw) ? { name, value: true } : /^(?:否|沒有|不是|取消|不勾)$/.test(raw) ? { name, value: false } : `「${name}」請說「是」或「否」。`
  if (kind === 'date') { const day = new RegExp(`^(?:${DATE})$`).test(raw) ? readDate(raw, today, today, 0) : null; return day ? { name, value: day } : `聽不懂「${name}」要改成哪一天。` }
  if (kind === 'number') {
    const s = raw.replace(/[，,\s]/g, ''), value = /^-?\d+(?:\.\d+)?$/.test(s) ? s : /^\D+$/.test(s) && number(s) >= 0 ? String(number(s)) : null
    return value === null ? `「${name}」要是數字，聽到的是「${raw}」。` : { name, value }
  }
  return { name, value: raw }
}

/**
 * 填表單：「部門業務部，數量填三，原因是筆電壞了」。一段一段看，開頭是哪一題就填哪一題；
 * 沒說是哪一題的，接在前一題的文字後面，或剛好是某一題的選項。
 */
export function fillIn(text: string, fields: SayField[], today: string): Said {
  const none = (why: string): Said => ({ kind: 'none', why })
  const said = text.normalize('NFKC').replaceAll(',', '，').trim()
  if (UNDO.test(trim(mend(said)))) return { kind: 'undo' }
  const parts = said.split(/[，。；;\n]+/).map((s) => s.trim()).filter(Boolean)
  if (!parts.length) return none('沒有聽到內容。')
  const values: Record<string, string | boolean | null> = {}, byLength = fields.toSorted((a, b) => b.name.length - a.name.length)
  /** 這一段是不是從某一題的名稱開始；同音也算。 */
  const start = (s: string) => {
    const chars = [...s.replace(/^[嗯啊呃那\s]+/, '')], heard = chars.flatMap((c, i) => (/\s/.test(c) ? [] : [{ i, s: spoken(c, true)[0]! }]))
    // 題目寫成「數量（台）」時，只說「數量」也算。
    for (const f of byLength) for (const name of [f.name, f.name.normalize('NFKC').replace(/\(.*?\)/g, '')]) {
      const n = spoken(name.normalize('NFKC').replace(/[\s()、,，/?:]/g, ''), true)
      if (n.length && n.every((c, k) => heard[k]?.s === c)) return { f, rest: chars.slice(heard[n.length - 1]!.i + 1).join('') }
    }
    return undefined
  }
  let last: SayField | null = null
  while (parts.length) {
    const part = parts.shift()!, hit = start(part)
    if (!hit) {
      if (last?.kind === 'text') { values[last.name] = `${String(values[last.name])}，${part}`; continue }
      const guess = valueOf(trim(part), undefined, fields, today)
      if (typeof guess === 'string') return none(`聽不懂「${part}」是哪一題，所以都沒有填。`)
      values[guess.name] = guess.value; last = null
      continue
    }
    const raw = hit.rest.replace(/^\s*(?:要填|填上|填|寫上|寫|選|是|為|改成|改為|:|：)?\s*/, '') || hit.rest
    const readOf = (s: string) => valueOf(hit.f.kind === 'date' ? mend(s) : s, hit.f, fields, today)
    let read = readOf(raw)
    // 說得快、沒有停頓：「部門業務部數量三」，前半段剛好是這一題的內容才切開；文字題不切。
    if (typeof read === 'string' && hit.f.kind !== 'text') {
      const chars = [...raw]
      for (let k = 1; k < chars.length; k++) {
        const more = chars.slice(k).join(''), cut = start(more) && readOf(trim(chars.slice(0, k).join('')))
        if (cut && typeof cut !== 'string') { read = cut; parts.unshift(more); break }
      }
    }
    if (typeof read === 'string') return none(read)
    values[read.name] = read.value; last = hit.f
  }
  return { kind: 'change', changes: [{ id: '', values }], unused: [] }
}

/** 給辨識模型的提示：這個畫面上有的名稱，專有名詞才聽得準。模型只看得了一小段，所以重要的放前面。 */
export function hints(on: Pick<SayContext, 'items' | 'fields'>, most = 180): string {
  const words = [...new Set([...on.items.map((i) => i.name), ...(on.fields ?? []).flatMap((f) => [f.name, ...f.options ?? []])].map((w) => w.trim()).filter((w) => w.length > 1 && w.length < 30))]
  let text = ''
  for (const w of words) { if (text.length + w.length + 1 > most) break; text += `${text && '、'}${w}` }
  return text && `以下是繁體中文的工作討論，會提到：${text}。`
}
