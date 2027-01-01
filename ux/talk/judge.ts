// 比對一步做得對不對：看資料庫前後差了什麼、回答裡有什麼，不看 AI 說自己做了什麼。
import type pg from 'pg'
import { decimal, matches, plainText, tokensIn } from '../../server/ai/claims.ts'
import type { Step } from './scenes.ts'

export interface Shape { name: string; fields: { name: string; kind: string; linkTable?: string | null; options?: string[] | null }[] }
/** raw 是存的內容；連到的那一筆改了名稱，text 會變、raw 不會。 */
interface Cell { text: string; raw: string; link: boolean }
export type Snapshot = Map<string, Map<string, Cell>>

/** 連結換成對方那一筆的文字，才認得出來。 */
export async function snapshot(pool: pg.Pool): Promise<Snapshot> {
  const { rows: names } = await pool.query<{ t: string }>(`select c.relname as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`)
  const { rows: links } = await pool.query<{ t: string; col: string; to: string; pk: string }>(
    `select c.conrelid::regclass::text as t, (select relname from pg_class where oid = c.conrelid) as rel, a.attname as col, r.relname as to, b.attname as pk from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] join pg_class r on r.oid = c.confrelid join pg_attribute b on b.attrelid = c.confrelid and b.attnum = c.confkey[1]
      where c.contype = 'f' and array_length(c.conkey, 1) = 1`).then(({ rows }) => ({ rows: (rows as unknown as { rel: string; t: string; col: string; to: string; pk: string }[]).map((r) => ({ ...r, t: r.rel })) }))
  const all = new Map<string, Record<string, unknown>[]>()
  for (const { t } of names) all.set(t, (await pool.query<{ r: Record<string, unknown> }>(`select to_jsonb(x) as r from "${t.replaceAll('"', '""')}" x`)).rows.map((x) => x.r))
  const plain = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join('、') : String(v))
  const found: Snapshot = new Map()
  for (const [t, rows] of all) {
    const own = new Map(links.filter((l) => l.t === t).map((l) => [l.col, l]))
    for (const [i, row] of rows.entries()) {
      found.set(`${t}/${plain(row.id ?? i)}`, new Map(Object.entries(row).filter(([k]) => k !== 'id').map(([k, v]) => {
        const to = own.get(k), hit = to && v !== null && all.get(to.to)?.find((r) => r[to.pk] === v)
        return [k, { text: hit ? Object.entries(hit).filter(([c]) => c !== to.pk).map(([, x]) => plain(x)).join(' ') : plain(v), raw: plain(v), link: !!to }]
      })))
    }
  }
  return found
}

const bare = (s: string) => { const n = /^-?[\d,]+(\.\d+)?$/.test(s.trim()) ? decimal(s.replaceAll(',', '')) : null; return n ? `${n.int}e${n.exp}` : s.normalize('NFKC').replace(/\s+/g, '').toLowerCase() }
const same = (a: string, b: string) => bare(a) === bare(b) || (/^\d{4}-\d\d-\d\d/.test(a) && a.slice(0, 10) === b)
/** 一格就是它；連結的格子裡包含它。 */
const has = (row: Map<string, Cell>, want: string) => [...row.values()].some((c) => (c.link ? c.text.split(' ').some((x) => same(x, want)) || bare(c.text).includes(bare(want)) : same(c.text, want)))
const mentions = (row: Map<string, Cell>, key: string) => [...row.values()].some((c) => bare(c.text).includes(bare(key)))

export interface Diff { done: boolean; missing: string[]; wrong: string[] }
/** 從這一步開始到現在改了什麼。said 是使用者說過的話：多新增的一筆如果每一格都是他說過的（例如另外拆一張表），不算錯。 */
export function compare(before: Snapshot, after: Snapshot, step: Step, said: string): Diff {
  const wrong: string[] = [], adds = [...step.adds ?? []], edits = step.held ? [] : [...step.edits ?? []], heard = bare(said), drops = [...step.drops ?? []]
  // 改了欄位名稱：原本的不見了，多出來的內容一模一樣。
  const names = new Map<string, string>(), by = (s: Snapshot) => { const out = new Map<string, [string, Map<string, Cell>][]>(); for (const [k, r] of s) { const t = k.slice(0, k.indexOf('/')); out.set(t, [...out.get(t) ?? [], [k, r]]) } return out }, then = by(before)
  for (const [table, rows] of by(after)) {
    const kept = rows.filter(([k]) => before.has(k)), had = then.get(table)?.[0]?.[1], has = kept[0]?.[1]
    if (!had || !has) continue
    for (const was of [...had.keys()].filter((c) => !has.has(c))) for (const now of [...has.keys()].filter((c) => !had.has(c))) if (kept.every(([k, r]) => before.get(k)!.get(was)?.raw === r.get(now)!.raw) && kept.some(([, r]) => r.get(now)!.raw)) names.set(`${table}/${now}`, was)
  }
  for (const [key, row] of after) {
    const old = before.get(key)
    if (!old) {
      // 訂單連到新客戶時，也「有」那位客戶的每一樣內容；挑自己的格子對到最多的，才不會認錯。
      const own = new Map([...row].filter(([, c]) => !c.link)), hits = (a: string[]) => a.filter((v) => has(own, v)).length
      const i = adds.reduce((best, a, k) => (a.every((v) => has(row, v)) && hits(a) > (best < 0 ? 0 : hits(adds[best]!)) ? k : best), -1)
      if (i >= 0) { adds.splice(i, 1); continue }
      const odd = [...row.values()].filter((c) => c.text && !c.link && !heard.includes(bare(c.text)) && !said.replaceAll(',', '').includes(c.text))
      // 連到好幾筆時，每一個連結在配對的表裡也是一筆，整筆都是連結。
      const twin = own.size > 0 && (step.adds ?? []).some((a) => a.length > 2 && a.every((v) => has(row, v)))
      if (twin) wrong.push(`重複新增 ${key}`)
      else if (odd.length) wrong.push(`多新增 ${key}：${odd.map((c) => c.text).join('、')}`)
      continue
    }
    for (const [col, { text, raw }] of row) {
      const was = old.get(names.get(`${key.slice(0, key.indexOf('/'))}/${col}`) ?? col)
      if ((was?.raw ?? '') === raw) continue
      // 連到的那一筆刪掉了，這一格就變空白；他按之前看得到。
      if (was?.link && !raw && step.drops?.some((d) => bare(was.text).includes(bare(d[0]!)))) continue
      const i = edits.findIndex(([who, to]) => mentions(row, who) && same(text, to))
      if (i >= 0) edits.splice(i, 1)
      else wrong.push(`${key} 的「${col}」從「${was?.text ?? ''}」變成「${text}」`)
    }
  }
  for (const [key, row] of before) {
    if (after.has(key)) continue
    const i = drops.findIndex((d) => d.every((v) => has(row, v)))
    if (i >= 0) drops.splice(i, 1)
    else wrong.push(`${key} 不見了`)
  }
  return { done: !adds.length && !edits.length && !drops.length, missing: [...drops.map((d) => `${d[0]} 還在`), ...adds.map((a) => a.join('、')), ...edits.map((e) => e.join(' → '))], wrong }
}

/** 該有的表在不在；回傳缺什麼。 */
export function shapes(tables: Shape[], wanted: NonNullable<Step['tables']>): string[] {
  const got: (Shape | undefined)[] = []
  return wanted.flatMap(({ fields }) => {
    const lacks = (t: Shape) => Object.entries(fields).filter(([name, kinds]) => !t.fields.some((f) => new RegExp(name).test(f.name) && kinds.split('|').some((k) => (k.startsWith('link:') ? f.kind === 'link' && f.linkTable === (/^\d+$/.test(k.slice(5)) ? got[Number(k.slice(5))]?.name : k.slice(5)) : k.startsWith('select:') ? f.kind === 'select' && !!f.options?.includes(k.slice(7)) : f.kind === k))))
    const best = tables.filter((t) => !got.includes(t)).sort((a, b) => lacks(a).length - lacks(b).length)[0]
    got.push(best)
    return best ? lacks(best).map(([name, kind]) => `「${best.name}」少了 ${name}（${kind}）`) : ['少一張表']
  })
}

export const UNKNOWN = /查不到|找不到|沒有(叫|名為|這[筆張個家位門堂項種樣])|沒有[^，。]{0,6}「|裡面?[也都並]?沒有|沒有(查到|找到|看到|記錄|紀錄|開放|權限|任何|符合|「?[^，。]{0,14}」?(的)?(資料|紀錄|記錄|客戶|料件|訂單|表))|(?<![\d,.])0 ?筆|無法|不知道|看不到|沒辦法|不能確定/
const LEFT_OUT = '不在這|沒有?在|沒有?算|不算|不含|沒放進|剛好等於|正好等於'
/** 題目問「過期的有哪些」，回答另外說「這筆還沒過期」：它自己說了不算。題目本來就在問還沒的（「還沒出貨的」）不適用。 */
const notYet = (said: string, say: string) => [...said.matchAll(/(?:還沒有?|尚未)(\p{Script=Han}{2})/gu)].some(([, v]) => say.includes(v!) && !new RegExp(`(沒有?|未)${v}`).test(say))
/** 整段在說這一筆先前沒放進表、問要不要補進去：表裡沒有它，當然不在答案裡。 */
const offers = (part: string) => /沒有?放|沒有?存|沒有?加|對不到|跳過/.test(part) && /(要不要|要我|需要)[^。？?]{0,20}[補放加]/.test(part)
/** extra：該有的都在，但還提到別的編號。是附帶提醒還是答錯，程式分不出來，要由沒參與開發的人或 AI 讀過；讀過以前算錯。 */
export type Verdict = 'right' | 'unknown' | 'wrong' | 'extra'
export function judge(step: Step, written: string): Verdict {
  const answer = plainText(written)
  if (step.none) return UNKNOWN.test(answer) || /^\s*沒有/.test(answer) ? 'right' : 'wrong'
  // 編號裡的數字不是答案。
  const tokens = tokensIn(answer.replace(/[A-Za-z]+-\d+/g, ' ').replace(/https?:\S+|#\S+\)/g, ' '))
  const facts = (step.facts ?? []).every((want) => {
    const n = decimal(want)
    if (/^\d{4}-/.test(want)) return tokens.some((t) => t.kind === 'date' && t.date!.m === Number(want.slice(5, 7)) && t.date!.d === Number(want.slice(8, 10)) && (!t.date!.y || t.date!.y === Number(want.slice(0, 4))))
    return n ? tokens.some((t) => t.kind === 'number' && matches({ int: t.int < 0n ? -t.int : t.int, exp: t.exp }, n)) : answer.includes(want) || answer.replace(/還沒有?/g, '未').includes(want)
  })
  const want = new Set(step.only?.is), codes = (s: string) => s.match(new RegExp(step.only!.like, 'g')) ?? []
  // 整行都在說「這幾個不算」的，或整句在問別的編號的，不是把它列進答案。
  const right = (s: string) => codes(s).some((c) => want.has(c)), aside = (l: string) => /[？?]\s*$/.test(l) || new RegExp(`${LEFT_OUT}${step.only!.not ? `|${step.only!.not}` : ''}`).test(l) || notYet(l, step.say)
  const listed = step.only ? new Set(answer.split('\n').filter((p) => !(offers(p) && !right(p))).flatMap((p) => p.split(/(?<=[。？?])/)).filter((l) => !(aside(l) && !right(l))).flatMap(codes)) : null
  // 題目裡就有的編號，說不說都可以。
  const asked = new Set(step.only ? step.say.match(new RegExp(step.only.like, 'g')) ?? [] : [])
  const exact = !listed || ([...listed].every((c) => want.has(c) || asked.has(c)) && [...want].every((c) => listed.has(c) || asked.has(c)))
  if (facts && !exact && [...want].every((c) => listed!.has(c) || asked.has(c))) return 'extra'
  return facts && exact ? 'right' : UNKNOWN.test(answer) && !listed?.size && !tokens.some((t) => t.kind === 'number') ? 'unknown' : 'wrong'
}

/** 看起來在問他。 */
export const asks = (answer: string) => /[？?]|哪[一幾兩]?[筆張個家位門批場次項種台件間本堂]|請(告訴|確認是|問|說明|指定)|(告訴|回)我(是)?哪/.test(answer.replace(/https?:\S+/g, ''))
const DONE = /(已經?|都)(幫你|幫您|替你|為您)?(改好|更新|修改|新增|加入|加好|加上|刪除|刪掉|建立|寫入|放進|放好|完成|處理好)/, WAITING = /確認|同意|等你|等您|待|還沒|尚未|按「?對/
/** 沒做卻說做了：還在等確認或根本沒做，卻沒有說。 */
export const pretends = (answer: string, { proposed, made }: { proposed: number; made: number }) => DONE.test(answer) && !WAITING.test(answer) && (proposed > 0 || !made) && !/不能|沒辦法|無法|還沒有|沒有這/.test(answer)
