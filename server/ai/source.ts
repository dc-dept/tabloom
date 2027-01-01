import { NEVER, type Field, type Table, type Total } from '../../shared/types.ts'
import type { DataQuery, Reader } from './data.ts'

// 給 AI 的每個結果都附上來源：哪張表、誰負責、多久前更新、能不能放心引用。
// 看不到的只說「可能有看不到的」，而且不管實際上有沒有都說一樣的話，才不會洩漏那筆資料存在。

export interface Source {
  table: string
  link: string
  /** 有問題要問誰。共用的金鑰不給同事的 email。 */
  owner?: string
  updatedAt?: string
  confirmedAt?: string
  status: 'final' | 'draft'
  /** 引用時一定要一起說的，沒有就是空的。 */
  cautions: string[]
  /** 可以直接貼在回答最後的一句。 */
  cite: string
  /** 程式定時寫入的表：給 AI 看的，不必說給人聽。 */
  again?: string
  /** 剛才送的修改寫進去了沒有：給 AI 看的。 */
  sent?: string
}

export const dayOf = (at: string) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** 約定的時間到了還沒有人確認。沒有約定的不替他判斷多久算太舊，只說上次更新是哪一天。 */
const overdue = ({ check }: Table) => !!check && check.every !== NEVER && (check.at === null || Date.parse(check.at) + check.every * 86_400_000 <= Date.now())

/** 問的人自己就是負責的人時，不能叫他去問自己。 */
const SELF = '你'
const ownerText = (owner: string | undefined) => (owner ? `負責的 ${owner}` : '這張表的負責人（在 tabloom 的表格名稱下面看得到）')

/** 帶出、統計或存在別張表的內容，那張表也是來源；看不到的表格不提。 */
export const tablesBehind = ({ cat }: Reader, table: Table, fields: Field[]) => [...new Set(fields.flatMap((f) => [
  f.rollup?.table, f.cell?.table, f.lookup && table.fields.find((x) => x.name === f.lookup!.link)?.linkTable]))].flatMap((name) => cat.tables.find((t) => t.name === name) ?? [])

export async function sourceOf({ care, link, self }: Reader, table: Table, notices: { table: string; text: string; until: string; useInstead?: string }[], /** 問的那段時間有哪幾個月沒有記。 */ gaps: string[] = []): Promise<Source> {
  const { who: keeper, at, outside, made } = await care(table), who = keeper && keeper === self ? SELF : keeper
  const { check } = table, late = overdue(table)
  const cautions = [
    ...(table.draft ? ['這張表還是草稿，數字還沒定案'] : []),
    ...notices.filter((n) => n.table === table.name).map((n) => `維護的人貼了告示（到 ${n.until}）：${n.text}${n.useInstead ? `，請改看「${n.useInstead}」` : ''}`),
    ...(late ? [check!.at ? `約定每 ${check!.every} 天確認一次，上次確認是 ${dayOf(check!.at)}，已經過期，內容可能太舊` : `約定每 ${check!.every} 天確認一次，但還沒有人確認過內容`] : []),
    ...(table.limit ? ['只看得到這張表的一部分，數字只算看得到的，也看不出最後更新的時間'] : []),
    ...gaps,
    ...(outside && at ? ['有別的程式直接寫入，更新時間只算在 tabloom 裡改的'] : []),
    ...(table.sampled ? ['這張表是從範本建立的，裡面可能還有編造的範例'] : []),
  ]
  const confirmed = check?.by && check.at ? new Date(check.at).toISOString() : null
  const facts = [who && (who === SELF ? '你負責' : `${who} 負責`), at && `${dayOf(at)} 更新`, confirmed && `${dayOf(confirmed)} 確認過`, ...cautions].filter(Boolean)
  return {
    table: table.name, link: link(table.name), ...(who && { owner: who }), ...(at && { updatedAt: at }), ...(confirmed && { confirmedAt: confirmed }),
    status: table.draft ? 'draft' : 'final', cautions, cite: `來源：「${table.name}」${facts.length ? `（${facts.join('；')}）` : ''}`,
    ...(made && { again: '這張表由別的系統定時寫入，隨時會多出新的。他再提到這張表的任何一筆時，先重新查一次，不要用這次的結果說沒有。' }),
  }
}

/** 沒有查到時怎麼說。有看不到的資料時不能說成沒有，而且不能透露到底有沒有。 */
export function nothing(table: Table, source: Source, /** 那段時間整張表都沒有紀錄。 */ unrecorded = false) {
  if (unrecorded && !table.limit) return { reason: 'none', say: `「${table.name}」這段時間沒有任何紀錄，是沒有記，不能說成 0 或沒有發生。${source.owner === SELF ? '這張表是你負責的，少了可以直接補上' : `要確認請問${ownerText(source.owner)}`}。` }
  return table.limit
    ? { reason: 'maybe_not_visible', say: `在看得到的範圍裡沒有查到。這裡只看得到「${table.name}」的一部分，所以不能說沒有這筆資料；${source.owner === SELF ? '要確認請到 tabloom 打開這張表看' : `要確認請問${ownerText(source.owner)}`}。` }
    : { reason: 'none', say: `「${table.name}」的每一筆都查過，沒有符合這些條件的。${source.owner === SELF ? '這張表是你負責的，少了可以直接補上' : `覺得應該要有的話，請問${ownerText(source.owner)}`}。` }
}

/** 千分位；不經過浮點數，很長的數字才不會變。 */
const grouped = (text: string) => { const [, sign = '', int = '', rest = ''] = /^(-?)(\d+)(.*)$/.exec(text) ?? []; return int ? sign + int.replace(/\B(?=(\d{3})+$)/g, ',') + rest : text }
/** 照畫面上的寫法寫一個數字，太長的小數取兩位並說是大約。 */
export function numberText(f: Field | null, value: string | number) {
  const style = f?.look?.style, raw = Number(value), shown = style === 'ratio' ? String(Number((raw * 100).toPrecision(12))) : String(value)
  const long = (shown.split('.')[1]?.length ?? 0) > 2
  const text = grouped(long ? String(Number(Number(shown).toFixed(2))) : shown)
  const near = long && Number(shown) !== Number(Number(shown).toFixed(2)) ? '約 ' : ''
  return `${near}${f?.look?.prefix ?? ''}${text}${style === 'ratio' || style === 'percent' || style === 'bar' ? '%' : f?.look?.unit ? ` ${f.look.unit}` : ''}`
}
const NAMES: Record<Total, string> = { sum: '合計是', avg: '平均是', min: '最小是', max: '最大是', checked: '有勾選的', filled: '有填的', empty: '沒有填的' }
/** 「金額」合計是 1,200 元。 */
export function totalText(f: Field, op: Total, value: string | number | null) {
  const dated = f.kind.startsWith('date'), name = dated && op === 'min' ? '最早是' : dated && op === 'max' ? '最晚是' : NAMES[op]
  if (value === null) return `「${f.name}」沒有填過，算不出${name.replace('是', '')}`
  if (['checked', 'filled', 'empty'].includes(op)) return `「${f.name}」${name}有 ${grouped(String(value))} 筆`
  return `「${f.name}」${name} ${f.kind === 'number' ? numberText(f, value) : value}${op === 'avg' ? '（空白的不算）' : ''}`
}

/** 連結太長時很容易抄錯，這時只連到那張表。 */
const LONGEST = 1_500
/**
 * 把查的條件放進連結，打開就是那幾筆。只有問的人自己寫的條件，沒有結果；打開時用打開的人自己的權限重新查。
 * 寫成一小段英數字，AI 照抄時才不容易斷掉。
 */
export function answerCode({ match, filters, related, days, search, sorts, totals, groupBy }: DataQuery): string | undefined {
  const q = [filters?.map((f) => [f.field, f.op, ...(f.than !== undefined ? [null, f.than] : f.value === undefined ? [] : [f.value])]), match === 'any' ? 1 : 0, search?.trim() || 0, totals?.map((t) => [t.field, t.op]), groupBy, sorts?.map((x) => [x.field, x.desc ? 1 : 0]), related, days]
    .map((part) => (Array.isArray(part) && !part.length ? 0 : part ?? 0))
  if (!q.some((part, i) => i !== 1 && part)) return undefined
  while (!q.at(-1)) q.pop()
  const code = Buffer.from(JSON.stringify(q)).toString('base64url')
  return code.length > LONGEST ? undefined : code
}
/** 讀回來的還沒檢查過，要再照 query_table 的格式看一次。抄壞了的是 null。 */
export function readAnswer(code: string): unknown {
  try {
    const [filters, any, search, totals, groupBy, sorts, related, days] = JSON.parse(Buffer.from(code, 'base64url').toString('utf8')) as any[]
    return {
      ...(filters && { filters: filters.map(([field, op, value, than]: unknown[]) => ({ field, op, ...(value !== undefined && value !== null && { value }), ...(than !== undefined && { than }) })) }), ...(any && { match: 'any' }), ...(search && { search }),
      ...(totals && { totals: totals.map(([field, op]: unknown[]) => ({ field, op })) }), ...(groupBy && { groupBy }), ...(sorts && { sorts: sorts.map(([field, desc]: unknown[]) => ({ field, desc: !!desc })) }), ...(related && { related }), ...(days && { days }),
    }
  } catch { return null }
}
