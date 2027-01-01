import { bomIn, grouped, times, type Bom, type BomPart } from '../../shared/view/bom.ts'
import type { BomAnswer, Table } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { bomTree, partsNamed } from '../view/bom.ts'
import { codeField, labelOf, Params } from '../row/rows.ts'
import { quote } from '../db.ts'
import type { Catalog } from '../table/catalog.ts'

// 問問看：「離心泵 A 的結構」「做 50 台要哪些料」「A 要幾個 B」「B 用在哪些成品」。
// 一定要說得出是哪個料件才回答，不然照平常的方式查。

const UP = /用在(?:哪|什麼)|(?:哪些?|什麼)(?:個|種)?(?:成品|產品|機種|機型).{0,6}(?:用到|用了|有用|會用|用)|(?:哪些?|什麼)(?:地方)?(?:會|有)?(?:用到|用了|有用)|影響.{0,4}(?:哪|什麼)/
const DOWN = /結構|展開|bom\b|物料清單|用料|用(?:了|到)?(?:哪些|什麼|多少|幾)|(?:哪些|什麼|多少|幾種)(?:料|零件|材料|原料|組件|零組件|東西)|(?:由|是)(?:哪些|什麼).{0,6}組成|備料/i
const EACH = /幾|多少/
const WORDS = /(?:請問|幫我|我想|想|看一下|看看|查一下|查詢|查|列出|給我|看|知道|一下|的|結構|展開|bom|物料清單|用料表?|用在|用了|用到|會用|有用|要用|需要|要準備|準備|備料|總共|一共|合計|哪些|哪個|哪裡|哪|什麼|多少|幾種|幾個|幾|成品|產品|機種|機型|零件|材料|原料|組件|零組件|地方|組成|影響|缺貨|如果|做|生產|組裝|是|由|會|有|要|用|料|到最底層|最底層|每一層|分別|各|嗎|呢|[?？,，。、!！\s])+/gi
const COUNT = /(?:做|生產|組裝|出貨|要出|製造|裝)\s*(\d[\d,]*(?:\.\d+)?)\s*(?:台|臺|個|組|套|支|件|部)|(\d[\d,]*(?:\.\d+)?)\s*(?:台|臺|套)/
const ITEMS = 12

const plain = (s: string) => s.normalize('NFKC').replace(/结构/g, '結構').replace(/展开/g, '展開').replace(/\s+/g, '').toLowerCase()

/** 問題裡提到哪幾個料件。「離心泵 A」和「離心泵」都有時，只算比較長的那一個。 */
async function mentioned(db: Db, cat: Catalog, { parts }: Bom, question: string) {
  const params = new Params(), said = params.add(question), code = codeField(parts), names = [labelOf(parts, 'p'), ...(code ? [`p.${quote(code.name)}`] : [])]
  const bare = (sql: string) => `lower(regexp_replace(normalize(${sql}, NFKC), '\\s', '', 'g'))`
  const { rows } = await db.query<{ id: string; label: string; said: string }>(
    names.map((n) => `select p.${quote(parts.primaryKey!)}::text as id, coalesce(${names[0]}, '') as label, ${bare(n)} as said from ${cat.ref(parts)} p where length(${bare(n)}) > 1 and strpos(${said}, ${bare(n)}) > 0`).join(' union all ') + ' limit 200', params.values)
  const taken: { from: number; to: number; id: string; label: string; said: string }[] = []
  for (const r of rows.toSorted((a, b) => b.said.length - a.said.length)) for (let at = question.indexOf(r.said); at >= 0; at = question.indexOf(r.said, at + 1)) {
    const to = at + r.said.length, over = taken.find((t) => at < t.to && to > t.from)
    // 同名的兩筆都留著，之後請他挑。
    if (over && !(over.from === at && over.to === to)) continue
    taken.push({ from: at, to, id: r.id, label: r.label, said: r.said })
  }
  return taken.toSorted((a, b) => a.from - b.from).filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)
}

export async function askBom(db: Db, cat: Catalog, tables: Table[], asked: string): Promise<{ table: string; answer: BomAnswer } | null> {
  const question = plain(asked), up = UP.test(question), down = DOWN.test(question)
  if (!up && !down && !(EACH.test(question) && /要|用|需/.test(question))) return null
  const boms = cat.tables.flatMap((t) => bomIn(t, cat.tables) ?? []).filter((b) => tables.includes(b.table) || tables.includes(b.parts)).filter((b, i, all) => all.findIndex((x) => x.parts === b.parts) === i)
  for (const bom of boms) {
    const hits = await mentioned(db, cat, bom, question), count = COUNT.exec(question), n = (count?.[1] ?? count?.[2] ?? '1').replace(/,/g, '')
    const to = (answer: Omit<BomAnswer, 'by' | 'n' | 'up'>, way = up) => ({ table: bom.parts.name, answer: { by: bom.table.name, up: way, n: way ? '1' : n, ...answer } })
    const choose = (list: { id: string; label: string }[]) => to({ say: '想看的是哪一個？', notes: [], items: [], more: Math.max(0, list.length - ITEMS), names: list.slice(0, ITEMS).map((p) => ({ id: p.id, name: p.label || `#${p.id}` })) })
    const twins = hits.filter((h, i) => hits.some((x, j) => i !== j && x.said === h.said))
    if (twins.length) return choose(twins)
    if (hits.length > 2) continue
    if (hits.length === 2 && !up) {
      // 「A 要幾個 B」：不管先說哪一個，從上層往下找。
      const [a, b] = hits as [typeof hits[0], typeof hits[0]]
      for (const [top, part] of [[a, b], [b, a]] as const) {
        const tree = await bomTree(db, cat, bom, top.id, false), found = tree.parts.find((p) => p.id === part.id)
        if (tree.loop) return to({ row: top.id, say: loopSay(tree.loop), notes: [], items: [], more: 0 }, false)
        if (found) return to({ row: top.id, say: `做 ${grouped(n)} ${tree.root.unit ?? '個'}「${top.label}」，總共要「${part.label}」${amount(found, n, found.unit)}。`, notes: notesOf(tree, bom, !!found.short), items: [], more: 0 }, false)
      }
      return to({ row: a.id, say: `「${a.label}」和「${b.label}」沒有用到對方。`, notes: [], items: [], more: 0 }, false)
    }
    if (hits.length !== 1 && !(up || down)) continue
    let root = hits.length === 1 ? hits[0] : undefined
    if (hits.length === 1 && !up && !down) continue
    if (!root) {
      // 「泵的結構」：沒有完全相同的名稱，就用剩下的字找相近的，讓他挑。
      const word = question.replace(COUNT, ' ').replace(WORDS, ' ').trim()
      if (!/結構|展開|bom|物料清單/i.test(question) && !up || word.length < 1 || /\s/.test(word)) continue
      const { exact, near } = await partsNamed(db, cat, bom.parts, word), list = [...exact, ...near]
      if (!list.length) continue
      if (list.length > 1) return choose(list)
      root = { from: 0, to: 0, said: word, ...list[0]! }
    }
    const tree = await bomTree(db, cat, bom, root.id, up)
    if (tree.loop) return to({ row: root.id, say: loopSay(tree.loop), notes: [], items: [], more: 0 })
    const ends = tree.parts.filter((p) => p.end), levels = Math.max(0, ...tree.parts.map((p) => p.level))
    return to({
      row: root.id,
      say: !tree.parts.length ? `「${root.label}」${up ? '沒有用在別的上層' : '下面沒有東西，它就是最底層'}。` : up ? `「${root.label}」往上共 ${levels} 層，最上層有 ${ends.length.toLocaleString()} 種，每一個總共用：` : `做 ${grouped(n)} ${tree.root.unit ?? '個'}「${root.label}」，往下共 ${levels} 層，最底層總共要 ${ends.length.toLocaleString()} 種：`,
      notes: notesOf(tree, bom), items: ends.slice(0, ITEMS).map((p) => ({ id: p.id, name: p.label, total: amount(p, up ? '1' : n, up ? tree.root.unit : p.unit) })), more: Math.max(0, ends.length - ITEMS),
    })
  }
  return null
}

const loopSay = (loop: { label: string }[]) => `${loop.map((l) => l.label).join(' → ')} → ${loop[0]!.label}，繞一圈又用到自己，所以算不出用量。`
const amount = (p: BomPart, n: string, unit: string | undefined) => { const t = times(p.total, n); return t === null ? '算不出來' : `${grouped(t)} ${unit ?? '個'}` }
const notesOf = (tree: { blank: number; ignored: string[]; partial: boolean }, bom: Bom, short = false) => [
  (tree.blank > 0 || short) && `「${bom.table.name}」有沒填的用量，合計可能少算`, tree.ignored.length > 0 && `「${tree.ignored.join('、')}」沒有算進去`, tree.partial && '只算你看得到的資料'].filter((x) => x !== false)
