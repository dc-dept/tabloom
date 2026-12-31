// 一格裡寫了兩件事，例如「王小明（A101）」「3 箱」，拆成各自一欄。

import { normalizeCell } from '../../../shared/import/csv.ts'

export interface Way { key: string; label: string; cut: (text: string) => string[] }

const CODE = String.raw`[A-Za-z]{0,4}-?\d[\w-]*`
const trimmed = (list: string[]) => list.map((x) => x.trim())
const by = (key: string, label: string, separator: RegExp): Way => ({ key, label, cut: (t) => trimmed(t.split(separator)).filter(Boolean) })

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** 「2026/1/1~2026/12/31」是從哪天到哪天；後面沒寫年份的，接著前面的年份。 */
function span(text: string): string[] {
  const at = [...text.matchAll(/\s*(?:[~～〜→]|至|到|\s[-－–—]\s|[–—])\s*|(?<=\d)[-－](?=\d)/g)]
  for (const m of at) {
    const from = normalizeCell(text.slice(0, m.index).replace(/^自|起$/g, ''), 'date') ?? '', rest = text.slice(m.index + m[0].length).replace(/[止迄]$/, '').trim()
    if (!DAY.test(from)) continue
    const short = /^(\d{1,2})[/.月-](\d{1,2})日?$/.exec(rest), year = Number(from.slice(0, 4))
    let to = normalizeCell(short ? `${year}/${short[1]}/${short[2]}` : rest, 'date') ?? ''
    if (short && DAY.test(to) && to < from) to = normalizeCell(`${year + 1}/${short[1]}/${short[2]}`, 'date') ?? ''
    if (DAY.test(to) && to >= from) return [from, to]
  }
  return [text]
}

const WAYS: Way[] = [
  { key: 'span', label: '開始與結束的日期分開', cut: span },
  { key: 'bracket', label: '括號裡外分開', cut: (t) => {
    // 「陳小美（代理）（A103）」有兩個括號時，要拆出來的是編號。
    const all = [...t.matchAll(/[(（[【]([^)）\]】]*)[)）\]】]/g)], m = all.find((x) => new RegExp(`^${CODE}$`).test(x[1]!.trim())) ?? all[0]
    return m ? trimmed([`${t.slice(0, m.index).trim()}${t.slice(m.index + m[0].length).trim()}`, m[1]!]) : [t]
  } },
  { key: 'code', label: '文字和號碼分開', cut: (t) => { const a = new RegExp(`^([^\\dA-Za-z]*[^\\s\\dA-Za-z\\p{P}\\p{S}])\\s*(${CODE})$`, 'u').exec(t) ?? new RegExp(`^(\\d+(?:\\.\\d+)?|${CODE})\\s*([^\\w\\s.,:/()（）-].*)$`).exec(t); return a ? trimmed([a[1]!, a[2]!]) : [t] } },
  by('space', '用空格分開', /\s+/), by('slash', '用斜線分開', /[/／]/), by('dash', '用橫線分開', /[-－–—]/), by('comma', '用逗號、頓號分開', /[,，、;；]/), by('colon', '用冒號分開', /[:：]/), by('bar', '用直線分開', /[|｜]/),
]
/** 一次最多拆成幾欄。 */
export const MOST_PARTS = 6

/** 每一筆拆好的樣子；段數多的併進最後一段，拆不開的整個留在第一段。 */
export function cutAll(way: Way, values: string[]): { parts: string[][]; width: number; whole: number } {
  const cuts = values.map((v) => way.cut(v.trim())), counts = new Map<number, number>()
  for (const c of cuts) if (c.length > 1) counts.set(c.length, (counts.get(c.length) ?? 0) + 1)
  const width = Math.min(MOST_PARTS, [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1)
  return { width, whole: cuts.filter((c, i) => c.length < 2 && values[i]!.trim()).length,
    parts: cuts.map((c) => (c.length <= width ? c : [...c.slice(0, width - 1), c.slice(width - 1).join(' ')])) }
}

/** 拆得開一半以上的方法，最像的排前面；結果相同的只留一個。 */
export function waysFor(values: string[]): Way[] {
  const filled = values.filter((v) => v.trim()), seen = new Set<string>()
  return WAYS.map((way) => ({ way, ...cutAll(way, filled) })).filter((x) => x.width > 1 && x.whole * 2 <= filled.length)
    .sort((a, b) => a.whole - b.whole).filter((x) => { const k = JSON.stringify(x.parts); return !seen.has(k) && !!seen.add(k) }).map((x) => x.way)
}

const endOf = (field: string) => (/合約|契約|有效|效期|保固|租|授權|證|保險/.test(field) ? '到期日' : '結束日')
/** 看內容猜每一段叫什麼；看不出來的接著原本的名稱編號。 */
export function namesFor(field: string, parts: string[][], width: number, taken: string[]): string[] {
  const used = new Set(taken.filter((n) => n !== field))
  // 起訖日期各自一欄，之後才排得成日曆、到期前才提醒得到；原本的寫法留著。
  if (width === 2 && parts.some((p) => p.length === 2) && parts.every((p) => p.length < 2 || p.every((d) => DAY.test(d)))) {
    return ['開始日', endOf(field)].map((name) => { let n = name; for (let i = 2; used.has(n); i++) n = `${name} ${i}`; return n })
  }
  const all = Array.from({ length: width }, (_, i) => parts.flatMap((p) => p[i] || []))
  const most = (list: string[], test: RegExp) => list.length > 0 && list.filter((v) => test.test(v)).length * 10 >= list.length * 8
  const person = /人|姓名|員|誰|窗口/.test(field)
  const guesses = all.map((list) => (most(list, /^0\d{1,2}-?\d{5,}/) ? '電話' : most(list, /^\S+@\S+$/) ? 'Email' : most(list, /^[A-Za-z]{1,4}-?\d+$/) ? (person ? '工號' : '編號')
    : most(list, /^#?\d{3,5}$/) && person ? '分機' : most(list, /^\d+(\.\d+)?$/) ? '數量' : most(list, /^(個|箱|包|台|支|張|件|組|盒|瓶|本|公斤|kg|公尺|元|人)$/i) ? '單位' : most(list, /[部課處組室]$/) ? '部門' : ''))
  // 原本的名稱留給看不出是什麼的第一段，通常就是主要的內容。
  const main = guesses.findIndex((g) => !g)
  return guesses.map((g, i) => {
    let name = i === Math.max(0, main) ? field : g || field
    for (let n = 2; used.has(name); n++) name = `${g || field} ${n}`
    used.add(name)
    return name
  })
}
/** 一眼就看得出一格寫了兩件事：大部分都有括號，而且括號裡的內容各不相同。 */
export function looksJoined(values: string[], field = ''): string[] | null {
  const filled = values.filter((v) => v.trim())
  if (filled.length < 5) return null
  const days = cutAll(WAYS[0]!, filled)
  if (days.width > 1 && days.whole * 5 <= filled.length) return ['開始日', endOf(field)]
  const { parts, whole } = cutAll(WAYS[1]!, filled), inner = parts.flatMap((p) => p[1] || [])
  return whole * 5 <= filled.length && new Set(inner).size * 2 > inner.length ? parts.find((p) => p.length > 1)! : null
}
export const areDays = (list: string[]) => list.length > 0 && list.every((v) => DAY.test(v))
export const isCount = (list: string[]) => list.length > 0 && list.every((v) => /^(0|[1-9]\d{0,14})(\.\d+)?$/.test(v))
