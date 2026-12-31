import type { Field } from '../types.ts'

/** 光是這一項不同，就不是同一個人或同一件東西。 */
const PROOF = /身[分份]證|統編|統一編號|生日|出生|工號|員編|學號|病歷|財產編號|序號/
/** 也會更新的聯絡方式：要兩項以上都不同才算。 */
const HINT = /手機|電話|行動|e-?mail|信箱|郵件|編號|代號|帳號|公司|客戶|廠商|學校|地址/i

const fold = (v: unknown) => String(v ?? '').normalize('NFKC').toLowerCase().replaceAll('臺', '台').replace(/^\+?886[\s-]*(\(0\))?/, '0').replace(/[^\p{L}\p{N}@]/gu, '')
/** 欄位說的是人；「名稱」要看內容像不像人名，而且表裡記的是手機、生日。店家搬家、換窗口時電話和地址會一起換，名稱一樣就是同一家。 */
const PERSON = /姓名|人$|員$|同仁|同事|學生|家長|住戶|病患|貴賓/
const aboutPeople = (fields: Field[], key: string[], old: (field: string) => unknown) => key.some((k) => PERSON.test(k)
  || /^[\u4e00-\u9fff]{2,4}$/.test(String(old(k) ?? '').trim()) && fields.some((f) => /手機|行動電話|生日|出生/.test(f.name)))
/** 英文名字的順序會對調：Amy Wang 和 Wang, Amy。 */
const words = (v: unknown): string[] => String(v ?? '').normalize('NFKC').toLowerCase().match(/[a-z]{2,}|\d+/g) ?? []
const sharesWord = (a: unknown, b: unknown) => { const w = words(b); return words(a).some((x) => w.includes(x)) }
const latin = (s: string) => /^[\x20-\x7e]*$/.test(s)

/**
 * 用來判斷的欄位一樣，其他內容卻不像同一筆：同名的另一個人，或編號被別人用過。
 * 回傳是哪幾欄不同；看起來是同一筆時是空的。空白的格子不算不同。
 */
export function unlike(fields: Field[], key: string[], label: string | null | undefined, old: (field: string) => unknown, now: (index: number) => unknown): string[] {
  const both = fields.flatMap((f, i) => {
    if (key.includes(f.name) || !['text', 'date', 'link', 'person'].includes(f.kind)) return []
    const a = fold(old(f.name)), b = fold(now(i))
    return a && b ? [{ name: f.name, a, b, index: i }] : []
  })
  if (label && !key.includes(label)) {
    // 編號一樣、名稱連一個字都不同。中文改成英文還是同一筆。
    const name = both.find((x) => x.name === label)
    return name && latin(name.a) === latin(name.b) && !(latin(name.a) ? name.a[0] === name.b[0] || sharesWord(old(label), now(name.index)) : [...name.a].some((c) => name.b.includes(c))) ? [label] : []
  }
  const proof = both.filter((x) => PROOF.test(x.name)), hint = both.filter((x) => !PROOF.test(x.name) && HINT.test(x.name))
  const apart = (list: typeof both) => list.filter((x) => x.a !== x.b)
  if (apart(proof).length) return apart([...proof, ...hint]).map((x) => x.name)
  return !proof.length && hint.length > 1 && aboutPeople(fields, key, old) && apart(hint).length === hint.length ? hint.map((x) => x.name) : []
}

/**
 * 表裡的編號每個都一樣長、有的以 0 開頭，貼上的卻比較短：Excel 把 00123 存成 123 了。
 * 有一個不是數字或比較長，就不是同一種編號。
 */
export function addZeros(cells: string[], old: string[]): { cells: string[]; count: number; example: [string, string] } | null {
  const known = [...new Set(old.map((v) => v.trim()).filter(Boolean))]
  const width = known[0]?.length ?? 0
  if (known.length < 3 || width < 2 || !known.every((v) => /^\d+$/.test(v) && v.length === width) || !known.some((v) => v.startsWith('0'))) return null
  const given = cells.filter((c) => c.trim())
  if (!given.every((c) => /^\d+$/.test(c.trim()) && c.trim().length <= width)) return null
  const short = given.find((c) => c.trim().length < width)
  if (!short) return null
  return { cells: cells.map((c) => (c.trim() ? c.trim().padStart(width, '0') : c)), count: given.filter((c) => c.trim().length < width).length, example: [short.trim(), short.trim().padStart(width, '0')] }
}
