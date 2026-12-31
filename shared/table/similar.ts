// 建新表以前，看現有的表裡有沒有在記同一件事的。只看名稱、欄位，以及內容有幾筆已經在裡面，不需要 AI。
// 傳進來的一定只能是本人看得到的表：回答裡會寫出表名。
import { GOOD_FIT, sameName } from '../import/match.ts'
import { meaning } from './meaning.ts'
import type { Table, TableMatch } from '../types.ts'

export interface NewTable { name: string; fields: string[]; /** 要放進去的有幾筆，以及 /match 比對內容的結果。 */ rows?: number; matches?: TableMatch[] }
export interface Similar {
  table: string
  /** 憑什麼說像：同樣的內容、同樣的欄位，或名稱說的是同一件事。 */
  why: 'rows' | 'fields' | 'name'
  /** 對得上的欄位，寫現有那張表的名稱。 */
  fields: string[]
  /** 大約有幾筆已經在裡面。 */
  known: number
}

/** 不會改變「記的是什麼」的字：年份、第幾版、哪個部門的、是清單還是一覽表。 */
const NOISE = [
  /[\s_]+/g,
  /^範本-|^範例[：:]/g, /[(（[【][^)）\]】]*[)）\]】]/g, /(民國)?\d{2,4}\s*(年度?|\/\d+|-\d+)?/g, /第?[一二三四\d]+季|[上下]半年|\d+月|q[1-4]/g,
  /^\d+\s*(f|樓)|^(櫃台|櫃檯|門口|大廳|前台)的?(?=..)|^(新人|新進)(人員|員工|同仁)?(?=..)/g, /^qc|^qa|^it(?![a-z])|^hr(?![a-z])/g, /副本|複製|copy( of)?|final|最新版?|新版|舊版|v\s*\d+|(list|tracker|log|table)$/g, /[\s_\-./／、]+/g,
  /(業務|採購|研發|品保|品管|製造|倉管|資訊|總務|人資|人事|財務|會計|設計|業管|採管|法務|封裝|客服|行銷|廠務|工安|稽核|行政|管理|生產|工程|物流|企劃|秘書)[一二三四五]?(部門?|課|處|室|組|科)的?/g, /^(我們?的?|本|各|全)?(部門|公司|單位|課內|組內|實驗室)的?(?=..)|^(新的?|大家的|共用)(?=..)/g,
]
/** 「維修紀錄表」和「維修登記」都是維修。 */
const FORM = /(基本資料表?|簽到[表簿]?|結果|發放|資料[表庫]?|管理表?|使用|總表|一覽表?|明細表?|對照表|統計表?|彙整表?|清單|名單|名錄|名冊|清冊|通訊錄|聯絡簿|列表|目錄|主檔|台帳|紀錄[表簿]?|記錄[表簿]?|登記[表簿]?|追蹤表?|表單?|冊|簿|單)$/
/** 表格名稱裡才有的說法，換成 meaning 看得懂的。 */
const SAID: [RegExp, string][] = [
  [/固定資產|財產|資產|器材|儀器|量具|機台|((投影機|筆記?型?電腦?|平板|相機|螢幕|印表機|電腦)[和、與及]?)+/g, '設備'], [/同仁|職員|人員|^人事$/g, '員工'], [/報修|叫修|送修|修繕|修理/g, '維修'], [/來訪|來賓|訪客|換證/g, '訪客'],
  [/請購|叫貨|訂貨/g, '採購'], [/預約|預訂|預借|外借|出借|租借|booking|reservation/g, '借用'], [/(員工|人員)?(教育訓練|培訓|受訓|上課|進修|研習|課程|training|訓練)+/g, '訓練'], [/協力廠商|下包商|包商|合作廠商/g, '廠商'], [/備品|文具|耗品|消耗品/g, '耗材'],
  [/檢測|檢驗|量測|試驗/g, '測試'], [/meetingroom/g, '會議室'], [/(軟體)?(授權|licen[sc]es?|序號)/g, '軟體授權'], [/bugs?|issues?|異常|缺失/g, '問題'], [/(識別證|員工證|感應卡|門禁卡|門卡)+/g, '門禁卡'], [/送樣|樣本|打樣|樣品/g, '樣品'], [/派車|用車|公務車/g, '公務車'], [/協議書?|契約書?|合約書/g, '合約'],
]

/** 隨手打的，看不出是什麼。 */
const BLANK = /^(工作表|sheet|新表|表格|測試|test|未命名|清單|名單|資料|無標題|untitled)?[\s\d]*$/

/** 這張表記的是什麼：「2026 業務部設備清冊」是設備。 */
export function subject(name: string): Set<string> {
  let s = name.normalize('NFKC').toLowerCase().trim()
  if (BLANK.test(s)) return new Set()
  s = s.replace(/公司車/g, '公務車').replace(/visitors?/g, '訪客')
  for (const n of NOISE) s = s.replace(n, '')
  for (let was = ''; was !== s;) { was = s; if (s.replace(FORM, '').length) s = s.replace(FORM, '') }
  for (const [from, to] of SAID) s = s.replace(from, to)
  return new Set(s !== '測試' && BLANK.test(s) ? [] : meaning(s))
}

/** 每張表都可能有的欄位，對得上也看不出是同一件事。 */
const COMMON = new Set(['姓名', '名', '日', '電話', '手機', '備註', '狀態', '數', '金', '編號', '地點', '部門', 'email', '說明', '人', '類別', '負責', '到期', '開始', '聯絡', '公司', '原因'])
const weigh = (field: string) => ([...meaning(field)].every((a) => COMMON.has(a)) ? 0.5 : 1)
/** 客戶和廠商的表長得一樣，記的是兩種對象。 */
const apart = (a: string, b: string) => { const x = meaning(a), y = meaning(b); return x.has('客戶') && y.has('供應商') || x.has('供應商') && y.has('客戶') }

/** 「哪天借」是「借日期」，「誰借的」是「借人」。 */
const plainly = (field: string) => field.replace(/^(哪一?天|何時|什麼時候|幾號)(.+)$/, '$2日期').replace(/^誰(.+?)的?$/, '$1人')

/** 欄位一對一對起來。 */
function pair(heads: string[], table: Table, about = subject(table.name), same?: Set<string>) {
  const fields = heads.map(plainly)
  const own = table.fields.filter((f) => !f.primaryKey)
  const all = fields.flatMap((h, i) => own.flatMap((f) => { const score = apart(h, f.name) ? 0 : sameName(h, f.name, table); return score >= 1.5 ? [{ i, f: f.name, score }] : [] })).sort((a, b) => b.score - a.score)
  const map = new Map<number, string>()
  // 名稱已經說是同一件事時，「來訪日期」就是訪客登記的「日期」。
  if (same) {
    const bare = (f: string) => { let x = f; for (const [from, to] of SAID) x = x.replace(from, to); for (const a of same) x = x.replace(a, ''); return x.length > 1 ? x : f }
    fields.forEach((h, i) => { const b = bare(h); for (const f of own) { const score = apart(h, f.name) ? 0 : sameName(b, bare(f.name), table) - 0.5; if (score >= 1) all.push({ i, f: f.name, score }) } })
  }
  for (const p of all) if (!map.has(p.i) && ![...map.values()].includes(p.f)) map.set(p.i, p.f)
  // 「儀器名稱」「器材」就是設備清冊的「品名」：都只是在說每一筆叫什麼。
  const title = (f: string) => { const m = [...meaning(f)]; return m.length > 0 && m.every((a) => a === '名' || a === '貨' || about.has(a)) }
  const label = table.labelField, i = fields.findIndex((h, n) => !map.has(n) && title(h))
  if (label && i >= 0 && title(label) && ![...map.values()].includes(label)) map.set(i, label)
  return map
}

const sum = (list: string[]) => list.reduce((n, f) => n + weigh(f), 0)
/** 每一筆在說哪個東西：代表的欄位；那一欄是單號時，看後面第一個不是編號的，例如借了哪台設備。 */
const thingOf = (t: Table) => {
  const label = t.fields.find((f) => f.name === t.labelField)
  return label && !meaning(label.name).has('編號') ? label.name : t.fields.find((f) => !f.primaryKey && ['text', 'link', 'links'].includes(f.kind) && !meaning(f.name).has('編號'))?.name
}
/** 名稱說的是不是同一件事：1 是，0.5 是有一部分一樣，0 看不出來，-1 是兩件事。 */
function sameSubject(a: Set<string>, t: Table) {
  const b = subject(t.name)
  if (!a.size || !b.size) return 0
  // 「設備借用」就是「借用紀錄」，因為那張表記的正是借了哪台設備；「鑰匙借用」不是。
  const more = [...a].filter((x) => !b.has(x)), less = [...b].filter((x) => !a.has(x))
  if (more.length === a.size) return -1
  const holds = (x: string) => t.fields.some((f) => meaning(f.name).has(x))
  return !less.length && more.every(holds) && (!more.length || [...b].some((x) => ACTS.has(x))) ? 1 : 0.5
}
/** 名稱在說發生了什麼事，不是一份東西的清單。 */
const ACTS = new Set(['借', '維修', '買', '訓練', '領', '送', '出', '入庫', '還', '拜訪'])

/** 範本裡的範例、只能看的表不建議拿來放資料。 */
const proper = (t: Table) => t.primaryKey !== null && !t.sampled && !t.practice

/** 最多提兩張，最像的在前面。 */
export function similarTables({ name, fields, rows = 0, matches = [] }: NewTable, tables: Table[]): Similar[] {
  const heads = fields.map((f) => f.trim()).filter(Boolean), about = subject(name)
  const found = tables.filter(proper).flatMap((t) => {
    const said = sameSubject(about, t), map = pair(heads, t, undefined, said === 1 ? about : undefined), own = t.fields.filter((f) => !f.primaryKey).map((f) => f.name), hit = [...map.values()]
    const mine = sum([...map.keys()].map((i) => heads[i]!)) / (sum(heads) || 1), theirs = sum(hit) / (sum(own) || 1)
    const m = matches.find((x) => x.table === t.name)
    const one = (why: Similar['why'], score: number, all = hit) => [{ score, similar: { table: t.name, why, fields: all, known: m?.known ?? 0 } }]
    const what = thingOf(t), core = !what || hit.includes(what)
    const placed = m?.map.filter((f) => f !== null) ?? []
    if (m && m.score >= GOOD_FIT && m.known * 3 >= rows && rows && placed.length * 2 >= heads.length) return one('rows', 3 + m.known / rows, placed)
    // 名稱說的是同一件事，欄位只要有一點對得上；完全對不上才是另一種。
    if (said === 1 && (heads.length < 2 || mine >= 0.15)) return one(heads.length > 1 && mine >= 0.6 ? 'fields' : 'name', 2 + mine)
    // 每月一份的檔案換了檔名，欄位一模一樣。
    if (heads.length > 2 && core && heads.every((h) => own.includes(h)) && (said !== -1 || theirs >= 0.4)) return one('fields', 1 + theirs)
    if (said === 0.5 && core && hit.length > 1 && mine >= 0.6) return one('fields', 1 + mine)
    if (said === 0 && core && hit.length > 2 && mine >= 0.75 && theirs >= 0.5) return one('fields', mine)
    if (said === -1 && core && hit.length > 2 && mine >= 0.8 && theirs >= 0.5) return one('fields', mine)
    return []
  }).sort((a, b) => b.score - a.score)
  return found.filter((x) => x.score > found[0]!.score - 1).slice(0, 2).map((x) => x.similar)
}

/** 沒有權限的表：只說有這張表、哪幾個欄位和他寫的相近，以及找誰開放。內容、筆數、選項與其他欄位都不說。 */
export interface Unseen { table: string; fields: string[]; ask: string }

/** 名稱裡有這個詞；中文常換個順序或縮寫，「調薪」就是「薪資調整」。 */
const has = (name: string, text: string) => name.includes(text) || /^[\u4e00-\u9fff]{2,4}$/.test(text) && [...text].every((c) => name.includes(c))

/** 找「設備」時，名稱裡有這個詞、說的是同一件事，或有這個欄位的表。 */
export function tablesAbout(text: string, tables: Table[]): Omit<Similar, 'known'>[] {
  const typed = text.trim().toLowerCase(), about = subject(typed)
  if (typed.length < 2) return []
  return tables.flatMap((t) => {
    const fields = [...pair([typed], t).values()], named = has(t.name.toLowerCase(), typed) || sameSubject(about, t) === 1
    return named || fields.length ? [{ table: t.name, why: named ? 'name' as const : 'fields' as const, fields }] : []
  }).sort((a, b) => Number(b.why === 'name') - Number(a.why === 'name')).slice(0, 5)
}
