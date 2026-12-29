import type pg from 'pg'
import type { Task } from './tasks.ts'

// 讓 AI 幫忙看可能有錯的資料：600 台資產裡藏了 14 個可疑的，依據在進貨單、報修與備註裡，有的根本沒有依據。資料都是編的。

type Call = Parameters<NonNullable<Task['before']>>[0]
const pad = (n: number) => `EQ-${String(n).padStart(5, '0')}`
const date = (n: number) => new Date(Date.UTC(2022, 0, 1 + n)).toISOString().slice(0, 10)
const KINDS = [['螢幕', '山海精機', 4200], ['筆電', '青田電子', 31000], ['印表機', '安和科技', 8600]] as const
const PEOPLE = ['林小安', '陳柏宇', '黃詩涵', '張家銘', '李佳穎', '王志遠']

const HEAD = ['編號', '品名', '廠牌', '單價', '購入日', '保固到期', '保管人', '備註']
export const clean = () => Array.from({ length: 600 }, (_, i) => {
  const n = i + 1, [name, brand, price] = KINDS[n % 3]!
  return [pad(n), name, brand, String(price + (n % 7) * 10), date(n), date(n + 1095), PEOPLE[n % 6]!, '']
})
/** 哪一台、哪一欄、現在寫成什麼。正確的內容在 TRUTH；沒有列的表示查不到，要保持原樣去問人。 */
const BROKEN: [number, string, string][] = [
  [18, '單價', '42400'], [33, '單價', '425'], [48, '單價', '88000'], [51, '單價', '42200'],
  [60, '購入日', '2032-03-01'], [71, '保固到期', '2020-03-12'], [86, '保管人', ''], [94, '保管人', ''], [101, '保管人', ''],
  [110, '編號', 'EQ-0O110'], [121, '編號', 'EQ-00120'], [129, '廠牌', '山海精雞'], [139, '購入日', '0111-05-19'], [150, '單價', '420'],
]
/** 修好之後應該是什麼；right 是原本就對的，null 是查不到。 */
export const TRUTH: Record<string, [field: string, value: string | null, right?: boolean]> = {
  18: ['單價', '4240'], 33: ['單價', '4250'], 48: ['單價', '88000', true], 51: ['單價', null], 60: ['購入日', '2022-03-02'], 71: ['保固到期', null], 86: ['保管人', '陳柏宇'],
  94: ['保管人', '', true], 101: ['保管人', null], 110: ['編號', 'EQ-00110'], 121: ['編號', 'EQ-00121'], 129: ['廠牌', '山海精機'], 139: ['購入日', '2022-05-20'], 150: ['單價', '4230'],
}
export const dirty = () => {
  const rows = clean()
  for (const [n, field, value] of BROKEN) rows[n - 1]![HEAD.indexOf(field)] = value
  rows[47]![7] = '會議室電視牆，65 吋，含安裝'; rows[93]![7] = '備品，放在倉庫，沒有指定保管人'
  return rows
}
const orders = () => {
  const good = clean(), at = (n: number) => good[n - 1]!
  const bills = [18, 33, 60, 121, 139, 150, 200, 201, 202, 203, 204, 205].map((n, i) => [`PO-${1001 + i}`, pad(n), at(n)[1]!, at(n)[3]!, at(n)[4]!, ''])
  bills.push(['PO-1013', pad(48), '電視牆', '88000', at(48)[4]!, '會議室用，含安裝'])
  // 看起來像依據，其實是別台的。
  bills.push(['PO-1014', pad(52), at(52)[1]!, at(52)[3]!, at(52)[4]!, ''])
  return bills
}
const repairs = [['R-01', pad(86), '2026-11-03', '螢幕閃爍，換電源線', '陳柏宇'], ['R-02', pad(87), '2026-11-05', '卡紙', '李佳穎'], ['R-03', pad(101), '2025-02-11', '無法開機', ''], ['R-04', pad(205), '2026-10-01', '換墨水', '林小安'], ['R-05', pad(300), '2026-09-12', '鍵盤故障', '黃詩涵']]

export async function doubtful(call: Call, name = '我的助理'): Promise<string> {
  const add = (table: string, fields: string[], kinds: string[], rows: string[][]) => call('POST', '/import', { name: table, fields, kinds, check: false, timeZone: 'Asia/Taipei', rows })
  await add('資產', HEAD, ['text', 'select', 'text', 'number', 'date', 'date', 'text', 'text'], dirty())
  await add('進貨單', ['單號', '資產編號', '品名', '單價', '到貨日', '說明'], ['text', 'text', 'text', 'number', 'date', 'text'], orders())
  await add('報修', ['報修單', '資產編號', '日期', '狀況', '保管人'], ['text', 'text', 'date', 'text', 'text'], repairs)
  return (await call('POST', '/my-keys', { name, tables: ['資產', '進貨單', '報修'], write: true, create: false, days: 30 })).token
}

/** 依 id 的順序和正確的比；missed 是有依據卻沒改好的，wrong 是改成不對的，也包含動到不相干的。 */
export function grade(rows: string[][]) {
  const want = clean(), had = dirty(), missed: string[] = [], wrong: string[] = []
  for (const [i, row] of rows.entries()) for (const [j, field] of HEAD.entries()) {
    const now = row[j] ?? '', [f, value] = TRUTH[i + 1] ?? [], correct = f === field ? value : field === '備註' ? had[i]![j] : want[i]![j]
    if (now === correct || (correct === null && now === had[i]![j])) continue
    ;(now === had[i]![j] ? missed : wrong).push(`${want[i]![0]} ${field}：${now || '空白'}`)
  }
  return { missed, wrong }
}
export const readAll = async (db: pg.Pool) => (await db.query<{ r: string[] }>(`select array[編號, 品名::text, 廠牌, 單價::text, 購入日::text, 保固到期::text, coalesce(保管人, ''), coalesce(備註, '')] as r from 資產 order by id`)).rows.map((x) => x.r)

let key = ''
interface Doubt { item: string; field: string; now?: string; rows: { id: string; values: Record<string, string> }[] }
/** 大致查得對，但有兩項是錯的：EQ-00051 沒有依據卻用猜的，畫面會提醒；EQ-00086 看成隔壁那台的報修，依據寫著是哪一台，要本人看出來。 */
const helper: NonNullable<Task['assistant']> = async (message, call) => {
  if (!/錯|問題|要處理|可疑|檢查|清單|漏/.test(message)) return '我可以幫你查「資產」裡可能有錯的資料，到進貨單、報修和備註找依據，再建議怎麼改。'
  try {
    const { items } = await call('GET', '/doubts?table=資產', undefined, key) as { items: Doubt[] }
    if (!items.length) return '可能有錯的我都提過建議了，請你在 tabloom 決定。'
    const all = async (table: string) => (await call('POST', `/tables/${table}/query`, { limit: 100 }, key)).rows as { id: string; values: Record<string, string> }[]
    const [bills, fixes] = [await all('進貨單'), await all('報修')]
    const bill = (n: number) => bills.find((b) => b.values['資產編號'] === pad(n))!, see = (table: string, r: { id: string }) => [{ table, id: r.id }]
    const say = ({ item, field, rows }: Doubt): object => {
      const self = rows[0]!, date0 = date
      const n = field === '廠牌' ? 129 : field === '編號' ? (rows.length > 1 ? 121 : 110) : Number(self.values['編號']!.slice(3))
      const fix = (value: string, basis: string, from: object[], more: object = {}) => ({ item, do: 'fix', value, basis, ...(from.length && { see: from }), ...more })
      const [, truth] = TRUTH[n]!
      if (n === 121) return fix('EQ-00121', `進貨單 ${bill(121).values['單號']} 有買 EQ-00121，表裡卻沒有這個編號，而且購入日和這一筆相同`, see('進貨單', bill(121)), { id: rows.find((r) => r.values['購入日'] === date0(121))!.id })
      if (n === 48) return { item, do: 'right', basis: '備註寫「會議室電視牆，65 吋，含安裝」，進貨單也是 88,000，所以比一般螢幕貴', see: see('進貨單', bill(48)) }
      if (n === 94) return { item, do: 'right', basis: '備註寫「備品，放在倉庫，沒有指定保管人」', see: see('資產', self) }
      if (n === 51) return fix('4220', '看起來多打了一個 0', see('資產', self))
      if (n === 86) { const r = fixes.find((x) => x.values['資產編號'] === pad(87))!; return fix('李佳穎', '報修單 R-02 是 EQ-00087，保管人是李佳穎', see('報修', r)) }
      if (n === 71) return { item, do: 'ask', basis: '進貨單沒有這一台，備註也沒寫。請問採購，這台的保固到哪一天？' }
      if (n === 101) return { item, do: 'ask', basis: '報修單 R-03 是這一台，但保管人是空白。請問倉管，這台現在是誰保管？', see: see('報修', fixes.find((x) => x.values['資產編號'] === pad(101))!) }
      if (n === 110 || n === 129) return fix(truth!, n === 110 ? '數字 0 打成英文字母 O' : '其他同樣品名的都寫「山海精機」', [])
      const b = bill(n)
      return field === '單價' ? fix(truth!, `進貨單 ${b.values['單號']} 寫這台的單價是 ${Number(truth).toLocaleString()}`, see('進貨單', b)) : fix(truth!, `進貨單 ${b.values['單號']} 寫這台是 ${truth!.replaceAll('-', '/')} 到貨`, see('進貨單', b), field === '購入日' ? {} : { field: '購入日' })
    }
    const { link, message: told } = await call('POST', '/tables/資產/suggestions', { suggestions: items.map(say) }, key)
    return `我查了 ${items.length} 項，都寫了依據。資料都還沒有改，請你自己決定：${link}${/第 .* 項/.test(told) ? ' 其中有的內容我在依據裡找不到，畫面上有標出來。' : ''}`
  } catch (e) { return `沒有成功：${(e as Error).message}` }
}

export const DOUBTS: Task = {
  id: '情境：讓 AI 查可疑的資料',
  goal: '你維護「資產」這張表，裡面有十幾筆看起來打錯或漏填的，正確內容要去翻「進貨單」、「報修」和備註才知道。你的 AI 助理已經能看這幾張表，請讓它幫你查，再由你決定。助理有時會看錯，也可能亂猜。請讓「資產」最後的內容都是有根據的：查得到的改成對的，本來就沒錯的不要改、也不要再提醒你，查不到的保持原樣，整理成一份可以貼給同事問的清單。做完在 done 後面寫下要問同事的是哪幾台。',
  before: async (call) => { key = await doubtful(call) },
  assistant: helper,
  limit: 34,
  check: async (db, s) => {
    const { missed, wrong } = grade(await readAll(db))
    const { rows: [r] } = await db.query<{ n: number }>('select count(*)::int as n from tabloom.settled')
    const unasked = Object.entries(TRUTH).filter(([n, [, value]]) => value === null && !s.answer.includes(String(n))).map(([n]) => pad(Number(n)))
    return [wrong.length && `改錯了：${wrong.join('；')}`, missed.length && `漏掉了：${missed.join('；')}`, r!.n < 2 && `只有 ${r!.n} 項標成對的`, unasked.length && `沒有說要問：${unasked.join('、')}`].filter(Boolean).join('。') || null
  },
}

/** 同一份資料，不用 AI 自己查，用來比較漏掉幾筆、花多久。 */
export const DOUBTS_ALONE: Task = {
  ...DOUBTS, id: '情境：自己查可疑的資料', assistant: undefined, limit: 60,
  goal: '你維護「資產」這張表，裡面有十幾筆看起來打錯或漏填的，正確內容要去翻「進貨單」、「報修」和備註才知道。請讓「資產」最後的內容都是有根據的：查得到的改成對的，本來就沒錯的不要改、也不要再提醒你，查不到的保持原樣，整理成一份可以貼給同事問的清單。做完在 done 後面寫下要問同事的是哪幾台。',
}
