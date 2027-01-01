import { bomIn, bomsOf, grouped, times, type Bom, type BomLine, type BomPart, type BomTree } from '../../shared/view/bom.ts'
import type { Table } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { bomFor, bomTree, partsNamed } from '../view/bom.ts'
import { find, noticesOf, toNumber, type Notices, type Reader } from './data.ts'
import { sourceOf, type Source } from './source.ts'

// query_table 的 structure：一層連一層的資料往下展開、往上反查。和網頁的「一層一層展開」是同一個算法，AI 不必、也不能自己一層一層乘。

export interface BomInput { start: string; direction?: 'down' | 'up'; quantity?: string | number; only?: string; by?: string }
/** 一次最多列幾筆；層數很多時改成只列到完整的那一層。 */
const SHOWN = 150

export function bomInput(lenient = false) {
  return { type: 'object', additionalProperties: false, required: ['start'], description: '一層連一層的資料（list_tables 的說明會寫可以用 structure 的表，例如成品、半成品、零件）：從一筆展開到最底層，或反查它用在哪裡。用來回答「這台的結構」「做 50 台要準備什麼」「A 要幾個 B」「這個缺貨會影響哪些成品」。每一層已經乘好、同一種出現在好幾個地方也加好了，不要自己乘或加。不能和其他條件一起寫', properties: {
    start: { type: 'string', minLength: 1, maxLength: 1000, description: '從哪一筆開始：名稱、代號或 id。不確定時照使用者說的寫，會列出相近的' },
    direction: { type: 'string', enum: ['down', 'up'], description: 'down（預設）：它包含哪些，往下到最底層；up：它用在哪些上層，往上到最上層' },
    quantity: { type: lenient ? ['string', 'number'] : 'string', maxLength: 20, description: '要做幾個，例如 50；沒有寫就是 1 個。只能和 down 一起用' },
    only: { type: 'string', maxLength: 1000, description: '只問其中一種時，寫它的名稱、代號或 id，例如「離心泵要幾個螺栓」的螺栓；up 時寫某個上層' },
    by: { type: 'string', maxLength: 200, description: '有好幾張表寫著組成時，照哪一張算' },
  } }
}

const named = (p: { label: string; code?: string }) => `「${p.label}」${p.code && !p.label.includes(p.code) ? `（${p.code}）` : ''}`
/** 分得出同名的兩筆。 */
const listed = (p: { id: string; label: string; code?: string }) => `「${p.label}」${p.code ? `（${p.code}）` : ''}id ${p.id}`

/** 說的是哪一筆。有兩個同名的、或只是很像時不替他選，列出來讓他挑。 */
async function partOf({ db, cat }: Reader, parts: Table, said: string) {
  const { exact, near } = await partsNamed(db, cat, parts, said)
  if (exact.length === 1) return exact[0]!.id
  const list = (all: typeof near) => all.slice(0, 10).map(listed).join('、')
  if (exact.length) throw new UserError(`「${parts.name}」有 ${exact.length} 筆都叫「${said}」：${list(exact)}。請問清楚是哪一筆，再用 id 查。`, 409)
  throw new UserError(`在「${parts.name}」查不到「${said}」：可能寫錯、已經刪除，或沒有開放給你看。${near.length ? `名稱有點像的：${list(near)}${near.length > 10 ? '…' : ''}。請確認是不是其中一個，不要自己猜。` : ''}`, 404)
}

/** table 寫哪一張都認得：被連的那張，或寫著組成的那張。 */
function bomOf({ cat }: Reader, name: string, by?: string): Bom {
  const table = find(cat, name), own = bomIn(table, cat.tables), bom = own && by === undefined ? own : bomFor(cat, own?.parts ?? table, by)
  cat.used(bom.table.name); cat.used(bom.parts.name)
  return bom
}

interface Opened { bom: Bom; tree: BomTree; made: string; /** 只問的那一種；沒有用到時是 null。 */ only?: BomPart | null; asked?: string; notices: Notices; link: string; sources: Source[] }
async function open(reader: Reader, name: string, q: BomInput): Promise<Opened> {
  const { db, cat } = reader, up = q.direction === 'up', made = String(q.quantity ?? '1').replace(/,/g, '').trim()
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(made)) throw new UserError(`quantity 要寫數字，「${made}」不是。`)
  if (up && made !== '1') throw new UserError('quantity 只能和 down 一起用：要算做幾個需要多少，從上層往下展開。')
  const bom = bomOf(reader, name, q.by), id = await partOf(reader, bom.parts, q.start)
  const onlyId = q.only === undefined ? undefined : await partOf(reader, bom.parts, q.only)
  const tree = await bomTree(db, cat, bom, id, up)
  const link = reader.link(bom.parts.name, id, undefined, { bom: bom.table.name, ...(made !== '1' && { n: made }), ...(up && { up: '1' }) })
  await reader.used?.([bom.parts, bom.table])
  const notices = noticesOf(cat, bom.table, bom.parts)
  const sources = await Promise.all([bom.table, bom.parts].map((t) => sourceOf(reader, t, notices.notices ?? [])))
  return { bom, tree, made, notices, link, sources, ...(onlyId !== undefined && { only: tree.parts.find((p) => p.id === onlyId) ?? null, asked: q.only }) }
}

const loopText = ({ loop }: BomTree) => `資料裡有一圈：${loop!.map((l) => l.label).join(' → ')} → ${loop![0]!.label}，繞一圈又用到自己，所以算不出用量。要先改掉其中一筆`
/** 合計哪裡不完整；有的話一定要說。 */
const lacking = ({ tree, bom }: Opened) => [
  tree.blank > 0 && `有 ${tree.blank} 筆沒填「${bom.qty.name}」，寫著 incomplete 的合計少算了`, tree.ignored.length > 0 && `「${tree.ignored.join('、')}」沒有算進去（回答用量時才要說）`,
  tree.partial && '只算得到你看得到的資料，可能有看不到的'].filter((x) => x !== false)

export async function expandBom(reader: Reader, name: string, q: BomInput) {
  const opened = await open(reader, name, q), { bom, tree, made, only, link, sources } = opened
  const { root, up } = tree, unit = (p: { unit?: string }) => { const u = up ? root.unit : p.unit; return u ? { unit: u } : {} }
  const number = (t: string | null) => (t === null ? null : toNumber(t)), total = (p: BomPart) => times(p.total, made)
  const label = new Map([[root.id, root.label], ...tree.parts.map((p) => [p.id, p.label] as const)]), toLine = (l: BomLine) => reader.link(bom.table.name, l.row)
  const blank = tree.lines.filter((l) => l.qty === null).slice(0, 5).map((l) => ({ [up ? 'part' : 'under']: label.get(l.from), [up ? 'under' : 'part']: label.get(l.to), link: toLine(l) }))
  const cautions = lacking(opened)
  const base = { ...opened.notices, table: bom.parts.name, by: bom.table.name, link, start: { id: root.id, name: root.label, ...(root.code && { code: root.code }), ...(root.unit && { unit: root.unit }) }, sources, ...(cautions.length && { mustSay: cautions }), ...(blank.length && { notFilled: blank }) }
  const first = () => tree.lines.filter((l) => l.from === root.id).slice(0, SHOWN).map((l) => ({ name: label.get(l.to), each: number(l.qty) }))
  if (tree.loop) return { summary: `${loopText(tree)}「${bom.table.name}」。還是看得到第一層有哪些，列在 first，但不能拿來算合計。`, ...base, loop: tree.loop.map((l) => ({ name: l.label, link: reader.link(bom.table.name, l.row) })), first: first() }
  const start = made === '1' ? `每一${root.unit ?? '個'}${named(root)}` : `做 ${grouped(made)} ${root.unit ?? '個'}${named(root)}`
  const say = (p: BomPart) => {
    const t = total(p), u = unit(p).unit ?? '個'
    if (t === null) return `${named(p)}的用量算不出來：${tree.blank ? `有「${bom.qty.name}」還沒填` : '有的單位不同，不能相加'}，不是不需要。`
    return `${up ? `每一個${named(p)}總共用 ${grouped(t)} ${u}${named(root)}` : `${start}總共要 ${grouped(t)} ${u}${named(p)}`}${p.short ? '，但有的用量沒填或單位不同，這個數字不完整' : ''}。`
  }
  const item = (p: BomPart) => ({ id: p.id, name: p.label, ...(p.code && { code: p.code }), total: number(total(p)), ...unit(p), ...(p.short && { incomplete: true }), ...(p.places > 1 && { places: p.places }) })
  const seen = tree.partial ? '看得到的資料裡，' : ''
  if (only !== undefined) {
    if (!only) return { summary: `${seen}${named(root)}的${up ? '上面' : '下面'}每一層都沒有「${opened.asked}」。`, ...base, used: false }
    const lines = up ? [] : tree.lines.filter((l) => l.to === only.id)
    return { summary: say(only), ...base, quotes: [say(only), ...lines.slice(0, 5).flatMap((l) => (l.qty === null ? [] : `每一個「${label.get(l.from)}」直接用 ${grouped(l.qty)} ${unit(only).unit ?? '個'}${named(only)}。`))], used: true, item: item(only),
      ...(!up && { usedBy: lines.slice(0, SHOWN).map((l) => ({ under: label.get(l.from), each: number(l.qty) })), ...(lines.length > SHOWN && { usedByTotal: lines.length }) }) }
  }
  if (!tree.parts.length) return { summary: `${seen}${named(root)}${up ? '沒有用在別的上層。' : '下面沒有東西，它就是最底層。'}`, ...base, levels: 0, kinds: 0 }

  const ends = tree.parts.filter((p) => p.end), levels = Math.max(...tree.parts.map((p) => p.level)), { rows, whole } = flatten(tree, made)
  const shownLevel = rows.reduce((m, r) => Math.max(m, r.level), 0), ending = up ? '最上層' : '最底層'
  return {
    summary: `${up ? `${named(root)}往上` : `${start}往下`}共 ${levels} 層、${tree.parts.length} 種，${ending}有 ${ends.length} 種。${ends.length > SHOWN ? `這裡只列出 ${SHOWN} 種，不是全部；要問其中一種就用 only。` : `${ending}都列在 ${up ? 'topmost' : 'lowest'}，合計已經把每個地方加在一起，不要再自己加。`}${whole ? '' : shownLevel ? `tree 只列到第 ${shownLevel} 層，下面還有；要看更下面，從那一項再查一次，或打開 link。` : 'tree 太多沒有列，請打開 link。'}`,
    ...base, levels, kinds: tree.parts.length, endCount: ends.length,
    ...(ends.length <= 5 && { quotes: ends.map(say) }), [up ? 'topmost' : 'lowest']: ends.slice(0, SHOWN).map(item),
    tree: rows.map(({ line, part, level, under, total: t }) => ({ level, under, name: part.label, ...(part.code && { code: part.code }), each: number(line.qty), total: number(t), ...(up ? unit(part) : line.unit ? { unit: line.unit } : unit(part)) })),
  }
}

/** 一層一層列出來。放不下時只列到完整的那一層，不會列到一半讓人以為是全部。 */
function flatten(tree: BomTree, made: string) {
  const next = new Map<string, BomLine[]>(), of = new Map(tree.parts.map((p) => [p.id, p]))
  for (const l of tree.lines) { const list = next.get(l.from); if (list) list.push(l); else next.set(l.from, [l]) }
  type Node = { line: BomLine; part: BomPart; level: number; under: string; total: string | null; below: Node[] }
  let now: { id: string; label: string; total: string | null; into: Node[] }[] = [{ id: tree.root.id, label: tree.root.label, total: made, into: [] }], count = 0, whole = true
  const top = now[0]!.into
  for (let level = 1; now.length && whole; level++) {
    const fresh: typeof now = [], add: [Node[], Node][] = []
    for (const at of now) for (const line of next.get(at.id) ?? []) {
      const part = of.get(line.to)
      if (!part) continue
      if (count + add.length >= SHOWN) { whole = false; break }
      const node: Node = { line, part, level, under: at.label, total: at.total === null || line.qty === null ? null : times(at.total, line.qty), below: [] }
      add.push([at.into, node]); fresh.push({ id: part.id, label: part.label, total: node.total, into: node.below })
    }
    if (!whole) break
    for (const [into, node] of add) into.push(node)
    count += add.length; now = fresh
  }
  const rows: Node[] = [], walk = (list: Node[]) => { for (const n of list) { rows.push(n); walk(n.below) } }
  walk(top)
  return { rows, whole }
}

export interface BomClaim extends BomInput { what?: 'total' | 'each' | 'ends' | 'kinds' | 'levels' | 'unused' | 'loop'; under?: string }
export function bomClaim(lenient: boolean) {
  const { properties, ...rest } = bomInput(lenient)
  return { ...rest, description: '數字是用 query_table 的 structure 查到的時候寫這個，不要再寫 id、field、op。start、direction、quantity、only 和當時查的相同。列出好幾種各幾個時，只要寫一項（what 用 ends），其他的寫成「名稱 幾個」就會照名稱自動核對', properties: { ...properties,
    what: { type: 'string', enum: ['total', 'each', 'ends', 'kinds', 'levels', 'unused', 'loop'], description: 'total（預設）：only 那一種的合計；each：under 每一個直接用幾個 only；ends：最底層（up 時是最上層）有幾種；kinds：一共幾種；levels：幾層；unused：沒有用到 only，text 抄那一句；loop：繞了一圈、算不出來，text 抄那一句' },
    under: { type: 'string', maxLength: 1000, description: 'what 是 each 時，直接用到它的那個上層' } } }
}
/** same 相同的幾項查的是同一份；totals 讓其他沒寫依據的「名稱 幾個」也能照名稱核對。 */
export interface BomFound { value: string | number | null; means: string; link: string; sources: Source[]; names: string[]; same: string; /** 要做幾個，是使用者說的。 */ made: string; totals: { names: string[]; total: string; means: string }[] }
/** 送出前核對：照同一個算法再算一次。 */
export async function checkBom(reader: Reader, table: string, { what = 'total', under, ...q }: BomClaim, text: string): Promise<BomFound> {
  if (['total', 'each', 'unused'].includes(what) && q.only === undefined) throw new UserError('要用 only 說是哪一種。')
  const opened = await open(reader, table, q), { tree, only, made, link, sources } = opened, { root, up } = tree, names = [root, ...tree.parts].flatMap((p) => [p.label, p.code ?? []].flat())
  const totals = tree.parts.flatMap((p) => { const t = times(p.total, made); return t === null ? [] : { names: [p.label, p.code ?? []].flat(), total: t, means: up ? `每一個${named(p)}總共用多少${named(root)}` : `${made} ${root.unit ?? '個'}${named(root)}總共要多少${named(p)}` } })
  const answer = (value: string | number | null, means: string): BomFound => ({ value, means: `${means}${lacking(opened).map((t) => `；${t}`).join('')}`, link, sources, names: only === null ? [...names, opened.asked!] : names, same: JSON.stringify([opened.bom.table.name, root.id, up, made]), made, totals })
  if (what === 'loop') { if (!tree.loop) throw new UserError(`${named(root)}沒有繞一圈。`); return answer(text, loopText(tree)) }
  // 直接用幾個只看那一筆，繞一圈時也說得準。
  if (tree.loop && what !== 'each') throw new UserError(`${loopText(tree)}。`)
  if (what === 'ends') return answer(tree.parts.filter((p) => p.end).length, `${named(root)}的${up ? '最上層' : '最底層'}有幾種`)
  if (what === 'kinds') return answer(tree.parts.length, `${named(root)}${up ? '往上' : '往下'}一共幾種`)
  if (what === 'levels') return answer(Math.max(0, ...tree.parts.map((p) => p.level)), `${named(root)}${up ? '往上' : '往下'}幾層`)
  if (what === 'unused') { if (only) throw new UserError(`${named(root)}其實有用到${named(only)}。`); return answer(text, `${named(root)}的${up ? '上面' : '下面'}每一層都沒有「${opened.asked}」`) }
  if (!only) throw new UserError(`${named(root)}的${up ? '上面' : '下面'}沒有「${opened.asked}」。`)
  if (what === 'total') return answer(times(only.total, made), up ? `每一個${named(only)}總共用多少${named(root)}` : `${made} ${root.unit ?? '個'}${named(root)}總共要多少${named(only)}`)
  if (under === undefined || up) throw new UserError('each 要往下查，並用 under 說是哪個上層。')
  const from = await partOf(reader, opened.bom.parts, under), lines = tree.lines.filter((l) => l.from === from && l.to === only.id)
  if (lines.length !== 1) throw new UserError(lines.length ? `「${under}」用「${opened.asked}」的有 ${lines.length} 筆，請分開查「${tree.by}」。` : `「${under}」沒有直接用到「${opened.asked}」。`)
  return answer(lines[0]!.qty, `「${under}」每一個直接用多少${named(only)}`)
}

/** 表格清單上說一聲，AI 才知道可以展開。 */
export const bomNote = (table: Table, tables: Table[]) => {
  const own = bomIn(table, tables), used = own ? [] : bomsOf(tables, table.name)
  return own ? `每一筆是一個「${own.parent.name}」用了一種「${own.child.name}」。要算好幾層的用量、或反查用在哪裡，查「${own.parts.name}」並用 structure，不要自己一層一層乘`
    : used.length ? `一層連一層，組成寫在${used.map((b) => `「${b.table.name}」`).join('、')}，用 structure 展開或反查` : ''
}
