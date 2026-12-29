// 用題庫替「問問看」評分：node ux/ask/score.ts [檔名的一部分] [--all]
// 五種結果：答對；反問要查哪張表；結果對但多提醒（另外說了某句沒看懂，不算進達標的答對）；老實（結果不對，但說出哪裡沒用到，或沒有給答案）；自信地答錯（最嚴重，目標是 0）。
import type { Answer } from '../../shared/types.ts'
import { batches, openBank, questions, unseen, type Question } from './bank.ts'

export type Verdict = 'right' | 'noted' | 'asked' | 'honest' | 'wrong'
type Sql = (text: string) => Promise<any[][]>
const text = (v: unknown) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : v === null || v === undefined ? '' : typeof v === 'boolean' ? String(v) : Number.isFinite(Number(v)) && v !== '' ? String(Number(v)) : String(v))

async function matches(q: Question, a: Answer, sql: Sql) {
  const expected = await sql(q.sql!)
  const nums = (g: readonly { label: string | null; value: string | null }[]) => g.filter((x) => Number(x.value)).map((x) => `${x.label ?? ''}=${text(x.value)}`).sort().join()
  // 兩邊各自的數字列在一起，也是「每一種各多少」。
  // 兩邊的名稱照提問的說法顯示，「今年上半年」與「上半年」是同一邊。
  if (q.type === 'groups' && a.sides) {
    const items = a.sides.items
    return items.length === expected.length && expected.every(([label, value]) => items.some((x) => (x.label.includes(text(label)!) || text(label)!.includes(x.label)) && text(x.value) === text(value)))
  }
  if (q.type === 'groups') return !!a.groups && nums(a.groups) === nums(expected.map(([label, value]) => ({ label: text(label), value })))
  if (q.type === 'value') {
    const want = text(expected[0]?.[0])
    if (a.sides) return [a.sides.diff, a.sides.winner].some((v) => v !== null && text(v) === want)
    // 「有幾家下過三張以上」：畫面上寫著共幾個。
    if (a.groups && a.calc?.having && String(a.groups.length) === want) return true
    // 問的是哪一組最多：那一組的名稱。
    if (a.groups) return a.groups.length > 0 && a.groups.every((g) => g.label === want || text(g.value) === want)
    if (a.value !== null) return text(a.value) === want
    if (a.take || a.total === 1) return a.rows.length > 0 && a.rows.every((r) => [...Object.values(r.values), ...Object.values(r.labels)].some((v) => text(v) === want))
    return String(a.total) === want
  }
  const ids = expected.map((r) => String(r[0]))
  // 問的是哪幾家：分組後列出的名稱剛好就是那幾家，也算列出來了。
  if (a.groups?.length && a.groups.length === ids.length) {
    const rows = await sql(`select * from "${q.table}" where id in (${ids.join(',')})`)
    if (rows.length === ids.length && rows.every((r) => a.groups!.some((g) => r.some((v) => text(v) === g.label)))) return true
  }
  if (a.table !== q.table) return false
  if (a.sides) return ids.length === 1 && a.sides.winner !== null && (await sql(`select * from "${q.table}" where id = ${ids[0]}`))[0]!.some((v) => text(v)?.toLowerCase() === a.sides!.winner!.toLowerCase())
  // 只給合計而沒有列出是哪幾筆，不算回答。
  if (a.groups || a.value !== null) return false
  return a.total === ids.length && a.rows.every((r) => ids.includes(r.id!))
}

export async function judge(q: Question, a: Answer, sql: Sql): Promise<Verdict> {
  const silent = !a.table || (!a.rows.length && !a.groups && a.value === null && !a.sides && a.unsure.length > 0)
  if (a.which) return 'asked'
  // 模型與規則讀得不一樣時會同時列出另一種讀法，所以答錯的不算自信。
  if (a.other && await judge(q, { ...a, other: undefined }, sql) === 'wrong') return 'asked'
  if (q.type === 'none') return silent ? 'right' : a.unsure.length ? 'honest' : 'wrong'
  if (silent) return 'honest'
  const ok = await matches(q, a, sql)
  if (q.missing) {
    const told = a.unsure.some((u) => [...u].filter((c) => q.missing!.includes(c)).length >= Math.min(2, u.length))
    return ok && told ? 'right' : told ? 'honest' : 'wrong'
  }
  return ok ? (a.unsure.length ? 'noted' : 'right') : a.unsure.length ? 'honest' : 'wrong'
}

/** 一行寫出是怎麼理解的。 */
export const brief = (a: Answer) => JSON.stringify({ t: a.table, f: a.filters.map((f) => `${f.link ? `${f.link}.` : ''}${f.field} ${f.op} ${f.value ?? ''}`), s: a.sorts.map((s) => `${s.field}${s.desc ? '↓' : '↑'}`).join() || undefined, take: a.take, calc: a.calc, sides: a.sides, v: a.value ?? undefined, g: a.groups?.slice(0, 4).map((g) => `${g.label}=${g.value}`), n: a.total, unsure: a.unsure, which: a.which, aside: a.aside?.length ? a.aside : undefined })

if (process.argv[1]?.endsWith('score.ts')) {
  const [part = ''] = process.argv.slice(2).filter((x) => !x.startsWith('--'))
  const bank = await openBank(process.env.ASK_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_bank')
  const sum = { right: 0, noted: 0, asked: 0, honest: 0, wrong: 0 }
  for (const file of [...batches(), ...(part.startsWith('fresh') ? unseen() : [])].filter((f) => f.includes(part))) {
    const count = { right: 0, noted: 0, asked: 0, honest: 0, wrong: 0 }
    for (const q of questions(file)) {
      // 出錯時使用者看到的是錯誤訊息，不是答案，所以算老實，但一定是沒答對。
      const a = await bank.ask(q.ask).catch((e: Error): Answer => ({ table: null, match: 'all', filters: [], sorts: [], take: null, calc: null, versus: null, unsure: [`出錯：${e.message}`], by: 'rules', rows: [], total: 0, value: null, groups: null, sides: null, near: [], maybe: [] }))
      const v = a.unsure[0]?.startsWith('出錯') ? 'honest' : await judge(q, a, bank.sql)
      count[v]++; sum[v]++
      if (v !== 'right' || process.argv.includes('--all')) {
        console.log(`${{ right: '○', noted: '◇', asked: '？', honest: '△', wrong: '✕' }[v]} ${q.ask}${q.missing ? `〔沒有：${q.missing}〕` : ''}\n    ${brief(a)}${v === 'right' || !q.sql ? '' : `\n    應該是 ${JSON.stringify((await bank.sql(q.sql)).slice(0, 5))}`}`)
      }
    }
    console.log(`${file}：${JSON.stringify(count)}`)
  }
  const n = sum.right + sum.noted + sum.asked + sum.honest + sum.wrong
  console.log(`共 ${n} 題，答對 ${sum.right}（${(sum.right / n * 100).toFixed(1)}%，達標看這個），結果對但多說了沒看懂 ${sum.noted}（合計 ${((sum.right + sum.noted) / n * 100).toFixed(1)}%），反問 ${sum.asked}，老實說不知道 ${sum.honest}，自信地答錯 ${sum.wrong}`)
  await bank.close()
}
