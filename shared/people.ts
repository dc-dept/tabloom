import { half } from './emails.ts'

// 找同事：看懂貼上的名單、比對名字。畫面與伺服器用同一套。

export interface Person { email: string; name: string | null; /** 公司帳號。 */ account: string | null; dept: string | null }
/** exact 是整個都一樣的，near 是有一部分符合的。 */
export interface Match { exact: Person[]; near: Person[] }
/** 公司目錄：off 是沒有設定，denied 是還沒有權限，down 是現在連不上。 */
export type DirectoryState = 'on' | 'off' | 'denied' | 'down'
export interface PeopleFound { people: Person[]; more: boolean; directory: DirectoryState }

const EMAIL = /^[!-?A-~]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d-]{2,}$/i
const HAN = /^\p{Script=Han}+$/u
export const isEmail = (text: string) => EMAIL.test(text)
/** 夠長才問公司目錄：中文兩個字，或英文、數字三個。太短會對到一大堆人，登入服務還可能把他們都匯入。 */
export const longEnough = (typed: string) => (typed.match(/\p{Script=Han}/gu)?.length ?? 0) >= 2 || (typed.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 3

/** 名單裡的一位。沒有 email 時，text 是他寫的姓名或帳號。 */
export interface Piece {
  text: string; email: string | null
  /** 寫在 email 旁邊的名字。 */
  name: string | null
  /** 名字和 email 只隔著空白：也可能是另一個人，要查了才知道。 */
  loose?: boolean
  /** 中間有空白、看不出是一個人還是好幾個人時，拆開的樣子。 */
  parts?: string[]
}

const clean = (text: string) => text.replace(/^[\s"'“”<(（]+|[\s"'“”>)）.。]+$/gu, '').replace(/^mailto:/i, '').replace(/\s+/g, ' ')
const HEAD = /^(姓名|名字|帳號|信箱|電子郵件|e-?mail|email address|name|account|部門|單位|department|dept|工號|職稱)$/i

/** 沒有 email 的一段：中文名字與帳號用空白隔開時是好幾個人，英文名字的空白是名字的一部分。 */
function names(text: string): Piece[] {
  const one = (t: string, parts?: string[]): Piece => ({ text: t, email: null, name: null, ...(parts && { parts }) })
  const whole = clean(text), words = whole.split(' ').filter(Boolean)
  if (!words.length) return []
  if (words.length === 1) return [one(whole)]
  if (words.every((w) => HAN.test(w) && w.length > 1) || words.every((w) => /[._\d@-]/.test(w))) return words.map((w) => one(w))
  if (words.every((w) => HAN.test(w))) return [one(words.join(''))]
  return [one(whole, words)]
}

/** 一段裡可能有好幾個 email，中間夾著名字。 */
function plain(text: string): Piece[] {
  const words = text.trim().split(/\s+/).map(clean).filter(Boolean), out: Piece[] = []
  if (!words.some(isEmail)) return names(text)
  let before: string[] = []
  for (const w of words) {
    if (!isEmail(w)) { before.push(w); continue }
    // 只有緊接在前面的那一個（英文是那一串）才可能是他的名字。
    const bad = before.filter((b) => /@|^[\w-]+(\.[\w-]+)+$/.test(b)), rest = before.filter((b) => !bad.includes(b))
    const label = rest.length && HAN.test(rest.at(-1)!) && rest.at(-1)!.length > 1 ? [rest.at(-1)!] : rest
    out.push(...bad.map((b): Piece => ({ text: b, email: null, name: null })), ...names(rest.slice(0, rest.length - label.length).join(' ')))
    out.push({ text: w.toLowerCase(), email: w.toLowerCase(), name: label.join(' ') || null, ...(label.length > 0 && { loose: true }) })
    before = []
  }
  return [...out, ...names(before.join(' '))]
}

/** 從 Excel、Outlook 或聊天複製的名單：逗號、分號、頓號、空白、換行、Tab 都可以，全形也可以。 */
export function readPeople(raw: string): Piece[] {
  const found: Piece[] = []
  const lines = half(raw).split(/[\n\r;]+/)
  lines.forEach((line, i) => {
    if (!line.trim()) return
    if (line.includes('\t')) {
      const cells = line.split('\t').map(clean).filter(Boolean)
      if (i === 0 && cells.every((c) => HEAD.test(c))) return
      const at = cells.find(isEmail)?.toLowerCase()
      // 一列是一個人：有 email 就用 email，其他格是姓名、部門。
      if (at && cells.filter(isEmail).length === 1) return void found.push({ text: at, email: at, name: cells.find((c) => !isEmail(c)) ?? null })
      return void cells.forEach((c) => found.push(...plain(c)))
    }
    if (i === 0 && lines.length > 1 && HEAD.test(clean(line))) return
    let rest = line
    for (let m; (m = /<\s*(?:mailto:)?([^<>\s]+@[^<>\s]+)\s*>/i.exec(rest)); rest = rest.slice(m.index + m[0].length)) {
      const quoted = /"([^"]*)"\s*$/.exec(rest.slice(0, m.index))
      const parts = (quoted ? rest.slice(0, quoted.index) : rest.slice(0, m.index)).split(/[,、]/)
      let name = quoted ? quoted[1]! : parts.pop()!
      // 「Wang, Amy <…>」的逗號是名字的一部分。
      const last = quoted ? undefined : parts.at(-1)
      if (last !== undefined && /^\s*[A-Za-z][A-Za-z' -]*$/.test(last) && /^\s*[A-Za-z][A-Za-z' .-]*$/.test(name)) name = `${parts.pop()},${name}`
      for (const p of parts) found.push(...plain(p))
      const at = clean(m[1]!).toLowerCase(), called = /^([^,]+),\s*(.+)$/.exec(clean(name))
      found.push(isEmail(at) ? { text: at, email: at, name: (called ? `${called[2]} ${called[1]}` : clean(name)) || null } : { text: at, email: null, name: null })
    }
    for (const p of rest.split(/[,、]/)) found.push(...plain(p))
  })
  // 同一個人貼了兩次只算一次；有名字的留著名字。
  const seen = new Map<string, Piece>()
  for (const p of found) {
    const key = p.email ?? p.text.toLowerCase(), was = seen.get(key)
    if (!was) seen.set(key, p)
    else if (!was.name && p.name) seen.set(key, { ...was, name: p.name, ...(p.loose && { loose: true }) })
  }
  return [...seen.values()]
}

const flat = (text: string | null) => (text ?? '').normalize('NFKC').toLowerCase().replace(/[\s,]+/g, '')
const wordsOf = (text: string | null) => (text ?? '').normalize('NFKC').toLowerCase().split(/[\s,]+/).filter(Boolean)
const sorted = (text: string | null) => wordsOf(text).toSorted().join(' ')

/** 打的字和這個人有多像：3 是一樣，2 是開頭一樣，1 是有一部分，0 是不符合。email 只比 @ 前面，後面大家都一樣；打到一半的 email 也只看前面。 */
export function likeness(p: Person, typed: string): number {
  const q = flat(typed), local = p.email.split('@')[0]!
  if (!q) return 0
  const own = [flat(p.name), flat(p.account), local.toLowerCase()].filter(Boolean)
  if (own.includes(q) || p.email.toLowerCase() === q || (p.name && sorted(p.name) === sorted(typed))) return 3
  if (own.some((t) => t.startsWith(q)) || (q.startsWith(`${local.toLowerCase()}@`) && p.email.toLowerCase().startsWith(q))) return 2
  return wordsOf(typed).every((w) => own.some((t) => t.includes(flat(w)))) ? 1 : 0
}

export function matchPeople(list: Person[], typed: string): Match {
  const ranked = list.map((p) => ({ p, n: likeness(p, typed) })).filter((x) => x.n > 0)
    .toSorted((a, b) => b.n - a.n || (a.p.name ?? a.p.email).localeCompare(b.p.name ?? b.p.email, 'zh-TW') || a.p.email.localeCompare(b.p.email))
  return { exact: ranked.filter((x) => x.n === 3).map((x) => x.p), near: ranked.filter((x) => x.n < 3).map((x) => x.p) }
}

/** 同一個 email 只留一位；各處知道的補在一起，前面的優先。 */
export function mergePeople(...lists: Person[][]): Person[] {
  const all = new Map<string, Person>()
  for (const p of lists.flat()) {
    const was = all.get(p.email)
    all.set(p.email, was ? { email: p.email, name: was.name ?? p.name, account: was.account ?? p.account, dept: was.dept ?? p.dept } : p)
  }
  return [...all.values()]
}

/** 名冊：每一列一個人，要有 email；看標題分辨姓名、帳號與部門，沒有標題時第一個不是 email 的當姓名。 */
export function readBook(raw: string): { people: Person[]; skipped: number } {
  const lines = half(raw).split(/\r?\n/).filter((l) => l.trim()), cut = lines.some((l) => l.includes('\t')) ? '\t' : ','
  const table = lines.map((l) => l.split(cut).map(clean)), head = table[0] && !table[0].some(isEmail) ? table[0] : null
  const at = (like: RegExp) => head?.findIndex((h) => like.test(h)) ?? -1
  const name = at(/姓名|名字|^name$|display/i), account = at(/帳號|account|^user/i), dept = at(/部門|單位|department|dept/i), body = head ? table.slice(1) : table
  const people = body.flatMap((c): Person[] => {
    const email = c.find(isEmail)?.toLowerCase()
    const pick = (i: number) => (i < 0 ? null : c[i]?.slice(0, 200) || null)
    return email ? [{ email, name: head ? pick(name) : c.find((x) => x && !isEmail(x))?.slice(0, 200) ?? null, account: pick(account)?.toLowerCase() ?? null, dept: pick(dept) }] : []
  })
  return { people: mergePeople(people), skipped: body.length - people.length }
}
