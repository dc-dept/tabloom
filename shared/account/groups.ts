import type { PeopleGroup } from '../types.ts'

// 群組的代號：從 Excel 貼上「代號、名稱」，之後打代號或名稱就找得到整組。

export interface GroupCode { code: string; name: string }
/** 一次分享給這麼多人以上時，先提醒。 */
export const MANY = 100
/**
 * 「全公司」這個群組的 claim：每一個用公司帳號登入、還在用的人都算，不看部門。用外面信箱邀請的不算。
 * 分享給它只能是「可以看」；同一個人另外在別的群組時照那個群組的（databases.ts 的 BEST）。
 */
export const EVERYONE = '*'
export const EVERYONE_NAME = '全公司'
export const isEveryone = (group: { claim: string | null }) => group.claim === EVERYONE

const CODE = /^[A-Za-z\d][A-Za-z\d._\-/]{0,39}$/
export const isCode = (text: string) => CODE.test(text)
const clean = (cell: string) => cell.normalize('NFKC').trim().replace(/^"(.*)"$/, '$1').trim()

/** 每一列一組。看標題分辨哪一欄是代號；沒有標題時，看哪一欄像代號。看不懂的列回到 skipped。 */
export function readCodes(raw: string): { rows: GroupCode[]; skipped: string[] } {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim())
  const cut = lines.some((l) => l.includes('\t')) ? '\t' : lines.some((l) => /[,，、]/.test(l)) ? /[,，、]/ : null
  // 只隔著空白時，代號在最前面或最後面，其他都是名稱。
  const loose = (l: string) => { const w = l.trim().split(/\s+/); return isCode(clean(w[0]!)) || w.length < 2 ? [w[0]!, w.slice(1).join(' ')] : [w.slice(0, -1).join(' '), w.at(-1)!] }
  const table = lines.map((l) => (cut ? l.split(cut) : loose(l)).map(clean))
  const at = table[0]?.findIndex((c) => /代號|代碼|編號|^code$/i.test(c)) ?? -1
  const named = at < 0 ? -1 : table[0]!.findIndex((c, i) => i !== at && /名稱|部門|單位|群組|組別|^name$/i.test(c))
  const rows = new Map<string, GroupCode>(), skipped: string[] = []
  table.forEach((cells, i) => {
    if (at >= 0 && i === 0) return
    const c = at >= 0 ? at : cells.findIndex(isCode), code = cells[c] ?? '', name = cells[named >= 0 ? named : cells.findIndex((x, n) => n !== c && x !== '')] ?? ''
    if (!isCode(code) || !name || name.length > 100) { skipped.push(lines[i]!.slice(0, 80)); return }
    // 同一個代號寫了兩次時，以後面的為準。
    rows.set(code.toLowerCase(), { code, name })
  })
  return { rows: [...rows.values()], skipped }
}

/** 貼上以後會怎麼變：新的、改名的、補上代號的，以及一樣的。 */
export function planCodes(groups: Pick<PeopleGroup, 'name' | 'code'>[], rows: GroupCode[]) {
  const plan = { fresh: [] as GroupCode[], renamed: [] as (GroupCode & { from: string })[], coded: [] as (GroupCode & { from: string | null })[], same: 0 }
  for (const r of rows) {
    const byCode = groups.find((g) => g.code?.toLowerCase() === r.code.toLowerCase()), byName = groups.find((g) => g.name === r.name)
    if (byCode?.name === r.name) plan.same++
    else if (byCode) plan.renamed.push({ ...r, from: byCode.name })
    else if (byName) plan.coded.push({ ...r, from: byName.code })
    else plan.fresh.push(r)
  }
  return plan
}

const flat = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
/** 打的字對得到哪些組：代號或名稱一樣的在最前面，再來是開頭一樣，最後是名稱裡有的。 */
export function matchGroups<G extends Pick<PeopleGroup, 'name' | 'code'>>(groups: G[], typed: string): { exact: G[]; near: G[] } {
  const q = flat(typed)
  if (!q) return { exact: [], near: [] }
  const rank = (g: G) => { const own = [flat(g.code ?? ''), flat(g.name)]; return own.includes(q) ? 3 : own.some((t) => t.startsWith(q)) ? 2 : own[1]!.includes(q) ? 1 : 0 }
  const found = groups.map((g) => ({ g, n: rank(g) })).filter((x) => x.n > 0).toSorted((a, b) => b.n - a.n || (a.g.code ?? '~').localeCompare(b.g.code ?? '~') || a.g.name.localeCompare(b.g.name, 'zh-TW'))
  return { exact: found.filter((x) => x.n === 3).map((x) => x.g), near: found.filter((x) => x.n < 3).map((x) => x.g) }
}
