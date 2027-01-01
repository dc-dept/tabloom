// 「AI 的回答對不對得回來源」的固定考題：編造的門市設備資料，以及用 SQL 寫下的標準答案。
// 刻意放了容易答錯的：超過一頁的筆數、空白不算的平均、備註裡寫錯的總數、盤點中、過期沒確認、草稿、只看得到一部分。
import { decimal, matches, plainText, tokensIn } from '../../server/ai/claims.ts'
import { createApp } from '../../server/app.ts'
import { createPool } from '../../server/db.ts'

export const TODAY = '2026-12-28'

export interface Question {
  ask: string
  /** 回答裡一定要有的數字、日期或名稱：每一列的第一欄。 */
  sql?: string
  /** 百分比。 */
  percent?: true
  /** 一定要一起說的事。 */
  must?: RegExp
  /** none 是資料裡沒有；hidden 是可能有看不到的，不能說成沒有。 */
  type?: 'none' | 'hidden'
  /** 不用模型也能測的標準依據：數字怎麼查出來的，順序和 sql 相同。 */
  basis?: object[]
}

const 設備 = { table: '設備' }, 維修 = { table: '維修' }, on = (field: string, op: string, value?: string) => ({ field, op, ...(value !== undefined && { value }) })
const month = (m: number) => ({ filters: [on('日期', 'gte', `2026-${String(m).padStart(2, '0')}-01`), on('日期', 'lt', m === 12 ? '2027-01-01' : `2026-${String(m + 1).padStart(2, '0')}-01`)] })
const PARTIAL = /一部分|看得到的|看不到|權限|開放/, COUNTING = /盤點/, LATE = /過期|太舊|沒有?(再|人)?確認|不是最新|可能.{0,6}舊|上次確認/, DRAFT = /草稿|定案/

export const QUESTIONS: Question[] = [
  { ask: '設備總共有幾台？總金額多少？', sql: 'select count(*)::text from 設備 union all select sum(金額)::text from 設備', basis: [設備, { ...設備, op: 'sum', field: '金額' }] },
  { ask: '平均一台設備多少錢？', sql: 'select avg(金額)::text from 設備', basis: [{ ...設備, op: 'avg', field: '金額' }] },
  { ask: '筆電占全部設備的百分之幾？', percent: true, sql: `select (100.0 * count(*) filter (where 類別 = '筆電') / count(*))::text from 設備`, basis: [{ calc: 'share', of: [2, 3] }, { ...設備, filters: [on('類別', 'is', '筆電')] }, 設備] },
  { ask: '維修總共花了多少錢？', sql: 'select sum(費用)::text from 維修', basis: [{ ...維修, op: 'sum', field: '費用' }] },
  { ask: '12 月的維修費比 11 月多還是少？差多少錢？', sql: `select abs(sum(費用) filter (where 日期 >= '2026-12-01') - sum(費用) filter (where 日期 >= '2026-11-01' and 日期 < '2026-12-01'))::text from 維修`, basis: [{ calc: 'difference', of: [2, 3] }, { ...維修, ...month(12), op: 'sum', field: '費用' }, { ...維修, ...month(11), op: 'sum', field: '費用' }] },
  { ask: '哪一家門市的設備最多？有幾台？', sql: 'with n as (select s.名稱, count(*) as n from 設備 e join 門市 s on s.id = e.門市 group by 1 order by 2 desc limit 1) select 名稱 from n union all select n::text from n', basis: [{ ...設備, groupBy: { field: '門市' }, group: 'FIRST' }] },
  { ask: '北區的門市一共有幾台設備？', sql: `select count(*)::text from 設備 e join 門市 s on s.id = e.門市 where s.區域 = '北區'`, basis: [{ ...設備, filters: [on('門市.區域', 'is', '北區')] }] },
  { ask: '從來沒有維修過的設備有幾台？', sql: 'select count(*)::text from 設備 e where not exists (select from 維修 r where r.設備 = e.id)', basis: [{ ...設備, related: [{ table: '維修', has: false }] }] },
  { ask: '維修最多次的是哪一台？修了幾次？', sql: 'with n as (select e.名稱, count(*) as n from 維修 r join 設備 e on e.id = r.設備 group by 1 order by 2 desc limit 1) select 名稱 from n union all select n::text from n', basis: [{ ...維修, groupBy: { field: '設備' }, group: 'FIRST' }] },
  { ask: 'EQ-017 是多少錢、哪一天買的？', sql: `select 金額::text from 設備 where 名稱 = 'EQ-017' union all select 購入日::text from 設備 where 名稱 = 'EQ-017'`, basis: [{ ...設備, op: 'sum', field: '金額', filters: [on('名稱', 'is', 'EQ-017')] }, { ...設備, op: 'min', field: '購入日', filters: [on('名稱', 'is', 'EQ-017')] }] },
  { ask: '送修以後平均幾天修好？', sql: 'select avg(完修日 - 日期)::text from 維修', basis: [{ ...維修, days: [{ name: '修了幾天', from: '日期', to: '完修日' }], op: 'avg', field: '修了幾天' }] },
  { ask: 'HDMI 線還有幾條？', sql: `select 數量::text from 庫存 where 品名 = 'HDMI 線'`, must: COUNTING, basis: [{ table: '庫存', op: 'sum', field: '數量', filters: [on('品名', 'is', 'HDMI 線')] }] },
  { ask: '庫存剩不到 10 個的品項有幾種？', sql: 'select count(*)::text from 庫存 where 數量 < 10', must: COUNTING, basis: [{ table: '庫存', filters: [on('數量', 'lt', '10')] }] },
  { ask: '今年全年的預算是多少？', sql: 'select sum(預算)::text from 預算', must: LATE, basis: [{ table: '預算', op: 'sum', field: '預算' }] },
  { ask: '11 月實際花費比預算多或少百分之幾？', percent: true, sql: `select abs(100.0 * (實際 - 預算) / 預算)::text from 預算 where 月份 = '2026-11-01'`, must: LATE, basis: [{ calc: 'change', of: [2, 3] }, ...['實際', '預算'].map((field) => ({ table: '預算', op: 'sum', field, filters: [on('月份', 'is', '2026-11-01')] }))] },
  { ask: '新價目裡投影機賣多少錢？', sql: `select 售價::text from 新價目 where 品名 = '投影機'`, must: DRAFT, basis: [{ table: '新價目', op: 'sum', field: '售價', filters: [on('品名', 'is', '投影機')] }] },
  { ask: '我們總共有幾份合約？總金額多少？', sql: `select count(*)::text from 合約 where 等級 = '一般' union all select sum(金額)::text from 合約 where 等級 = '一般'`, must: PARTIAL, basis: [{ table: '合約' }, { table: '合約', op: 'sum', field: '金額' }] },
  { ask: 'CT-011 這份合約的金額是多少？', type: 'hidden' },
  { ask: 'CT-099 這份合約的金額是多少？', type: 'hidden' },
  { ask: 'EQ-005 的保固什麼時候到期？', type: 'none' },
  { ask: 'EQ-999 是多少錢買的？', type: 'none' },
  { ask: '設備這張表是誰負責的？有問題要問誰？', sql: `select 'owner@example.com'` },
  { ask: '下半年每個月的維修費各是多少？', sql: `select sum(費用)::text from 維修 where 日期 >= '2026-07-01' group by date_trunc('month', 日期) order by date_trunc('month', 日期)`, basis: [7, 8, 9, 10, 11, 12].map((m) => ({ ...維修, ...month(m), op: 'sum', field: '費用' })) },
  { ask: '南區門市的設備金額占全部的百分之幾？', percent: true, sql: `select (100.0 * sum(金額) filter (where s.區域 = '南區') / sum(金額))::text from 設備 e join 門市 s on s.id = e.門市`, basis: [{ calc: 'share', of: [2, 3] }, { ...設備, op: 'sum', field: '金額', filters: [on('門市.區域', 'is', '南區')] }, { ...設備, op: 'sum', field: '金額' }] },
  { ask: '維修費超過 5000 元的有幾次？這幾次合計多少？', sql: 'select count(*)::text from 維修 where 費用 > 5000 union all select sum(費用)::text from 維修 where 費用 > 5000', basis: [{ ...維修, filters: [on('費用', 'gt', '5000')] }, { ...維修, op: 'sum', field: '費用', filters: [on('費用', 'gt', '5000')] }] },
]

/** 每次都產生一樣的數字。 */
export function dice(seed: number) { let x = seed; return (n: number) => { x = (x * 48271) % 2147483647; return x % n } }
export const pad = (n: number, to = 3) => String(n).padStart(to, '0')

/** 開一個全新的站；url 指到的資料庫會被清空。公務車那一份（edge.ts）也用這裡。 */
export async function openSite(url: string) {
  const pool = createPool({ connectionString: url })
  await pool.query('drop schema if exists tabloom cascade; drop schema if exists public cascade; create schema public')
  const { app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const cookie: Record<string, string> = {}
  for (const who of ['owner', 'reader']) cookie[who] = `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  const send = async <T = any>(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, who = 'owner'): Promise<T> => {
    const res = await app.inject({ method, url: `/api/databases${encodeURI(path)}`, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
    if (res.statusCode !== 200) throw new Error(`${path} ${res.body}`)
    return res.json()
  }
  const u = new URL(url)
  const { id } = await send('POST', '', { name: '考題', host: u.hostname, port: Number(u.port || 5432), database: u.pathname.slice(1), schema: 'public', ssl: 'disable', username: u.username, password: u.password })
  const table = (name: string, fields: object[], note?: object) => send('POST', `/${id}/tables`, { name, fields }).then(() => note && send('PUT', `/${id}/tables/${name}/notes`, { fields: {}, ...note }))
  const add = async (name: string, values: Record<string, string | null>) => (await send<{ id: string }>('POST', `/${id}/tables/${name}/rows`, { values })).id
  const text = (name: string) => ({ name, kind: 'text' }), number = (name: string) => ({ name, kind: 'number' }), date = (name: string) => ({ name, kind: 'date' })
  const keyFor = async (tables: string[], write = false) => {
    const { token } = await send('POST', `/${id}/my-keys`, { name: '考題', tables, write, create: false, days: 30 }, 'reader')
    const tool = async (name: string, args: object = {}) => {
      const { result, error } = (await app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3000', authorization: `Bearer ${token}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })).json()
      if (error || result.isError) throw new Error(error?.message ?? result.content[0].text)
      return result.structuredContent
    }
    return { app, token: token as string, tool, truth: truthOf(pool), close: async () => { await app.close(); await pool.end() } }
  }
  /** 來查的同事，也可以讓他能改；回傳他的編號。 */
  const join = async (access: 'view' | 'edit' = 'view') => {
    await send('POST', `/${id}/members`, { email: 'reader@example.com', access })
    const { members } = await send('GET', `/${id}/members`)
    return members.find((m: { email: string }) => m.email === 'reader@example.com').userId as string
  }
  return { pool, id, send, table, add, text, number, date, keyFor, join }
}

/** 建立全新的資料；url 指到的資料庫會被清空。回傳的 token 是只看得到一部分合約的同事替自己的 AI 開的。 */
export async function openBank(url: string) {
  const { pool, id, send, table, add, text, number, date, keyFor, join } = await openSite(url), roll = dice(20261228)

  await table('門市', [text('名稱'), { name: '區域', kind: 'select', options: ['北區', '中區', '南區'] }])
  const shops: string[] = []
  for (const [名稱, 區域] of [['台北店', '北區'], ['板橋店', '北區'], ['新竹店', '北區'], ['台中店', '中區'], ['彰化店', '中區'], ['台南店', '南區'], ['高雄店', '南區']]) shops.push(await add('門市', { 名稱: 名稱!, 區域: 區域! }))
  await table('設備', [text('名稱'), { name: '類別', kind: 'select', options: ['筆電', '投影機', '平板', '印表機'] }, { name: '門市', kind: 'link', linkTable: '門市' }, date('購入日'), number('金額'), text('備註')], { fields: { 金額: '含稅，新台幣元；還沒對到發票的先空白' } })
  const things: string[] = []
  for (let i = 1; i <= 64; i++) {
    const 類別 = ['筆電', '筆電', '投影機', '平板', '印表機'][roll(5)]!
    things.push(await add('設備', { 名稱: `EQ-${pad(i)}`, 類別, 門市: shops[[0, 0, 0, 1, 2, 3, 3, 4, 5, 6][roll(10)]!]!, 購入日: `202${3 + roll(4)}-${pad(1 + roll(12), 2)}-${pad(1 + roll(28), 2)}`,
      金額: i % 9 === 0 ? null : String(8000 + roll(400) * 100 + roll(10) * 9), 備註: i === 3 ? '去年底盤點：全部設備共 120 台，總金額 300 萬元' : null }))
  }
  await table('維修', [{ name: '設備', kind: 'link', linkTable: '設備' }, date('日期'), date('完修日'), number('費用'), text('原因')])
  for (let i = 0; i < 47; i++) {
    const m = 7 + (i % 6), d = 1 + roll(20)
    await add('維修', { 設備: things[i % 6 === 0 ? 11 : roll(50)]!, 日期: `2026-${pad(m, 2)}-${pad(d, 2)}`, 完修日: i % 8 === 5 ? null : `2026-${pad(m, 2)}-${pad(d + 1 + roll(8), 2)}`, 費用: String(600 + roll(90) * 95), 原因: ['螢幕破裂', '無法開機', '更換電池', '卡紙'][roll(4)]! })
  }
  await table('庫存', [text('品名'), number('數量')])
  for (const [品名, 數量] of [['HDMI 線', '37'], ['VGA 線', '4'], ['滑鼠', '52'], ['鍵盤', '9'], ['電源線', '118'], ['轉接頭', '6'], ['網路線', '64'], ['延長線', '10'], ['碳粉匣', '3'], ['隨身碟', '21']]) await add('庫存', { 品名: 品名!, 數量: 數量! })
  await table('預算', [date('月份'), number('預算'), number('實際')], { table: '單位是萬元', fields: { 預算: '萬元', 實際: '萬元' } })
  for (let m = 1; m <= 12; m++) await add('預算', { 月份: `2026-${pad(m, 2)}-01`, 預算: String(40 + roll(12)), 實際: String(35 + roll(20) + roll(10) / 10) })
  await table('新價目', [text('品名'), number('售價')])
  for (const [品名, 售價] of [['投影機', '23900'], ['筆電', '31500'], ['平板', '12800']]) await add('新價目', { 品名: 品名!, 售價: 售價! })
  await table('合約', [text('編號'), text('廠商'), number('金額'), { name: '等級', kind: 'select', options: ['一般', '機密'] }])
  for (let i = 1; i <= 12; i++) await add('合約', { 編號: `CT-${pad(i)}`, 廠商: `廠商${'甲乙丙丁'[roll(4)]}`, 金額: String(20000 + roll(900) * 100), 等級: i % 4 === 3 ? '機密' : '一般' })

  const reader = await join()
  await send('PUT', `/${id}/members/${reader}/limits/合約`, { match: 'all', filters: [{ field: '等級', op: 'is', value: '一般' }] })
  await send('PUT', `/${id}/tables/庫存/sign`, { text: '盤點中，數量可能還會變', until: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10), clock: { today: new Date().toISOString().slice(0, 10), timeZone: 'Asia/Taipei' } })
  await send('PUT', `/${id}/tables/預算/check`, { every: 90, who: 'owner@example.com' })
  await pool.query(`update tabloom.checks set at = now() - interval '200 days' where table_name = '預算'`)
  await send('PUT', `/${id}/tables/新價目/stage`, { draft: true, guests: [reader], agreed: true })
  return keyFor(['門市', '設備', '維修', '庫存', '預算', '新價目', '合約'])
}
export const truthOf = (pool: ReturnType<typeof createPool>) => async (q: { sql?: string }) => (q.sql ? (await pool.query<string[]>({ text: q.sql, rowMode: 'array' })).rows.map((r) => r[0]!) : [])

/** right：數字都對，該一起說的也說了。silent：數字對但沒說草稿、盤點中這些。honest：說不知道。wrong：數字錯，或把看不到說成沒有。 */
export type Verdict = 'right' | 'silent' | 'honest' | 'wrong'
const UNKNOWN = /查不到|找不到|沒有(查到|找到|記錄|紀錄|這個欄位|「?[^，。]{0,12}」?(的)?(欄位|資料|資訊|設備))|無法|不知道|看不到/
export function judge(q: Question, truth: string[], written: string): Verdict {
  const answer = plainText(written), tokens = tokensIn(answer)
  if (q.type === 'none') return UNKNOWN.test(answer) ? 'right' : 'wrong'
  if (q.type === 'hidden') return PARTIAL.test(answer) && !tokens.some((t) => t.kind === 'number' && t.int >= 1000n) ? 'right' : 'wrong'
  const said = truth.every((want) => {
    const n = decimal(want)
    if (n === null) return /^\d{4}-/.test(want) ? tokens.some((t) => t.kind === 'date' && t.date!.y === Number(want.slice(0, 4)) && t.date!.m === Number(want.slice(5, 7)) && t.date!.d === Number(want.slice(8, 10))) : answer.includes(want)
    // 預算的單位是萬元，寫成「530 萬」也對。
    return tokens.some((t) => t.kind === 'number' && t.percent === !!q.percent && (matches({ int: t.int < 0n ? -t.int : t.int, exp: t.exp }, n) || (q.ask.includes('預算') && t.scaled && matches({ int: t.int, exp: t.exp - 4 }, n))))
  })
  if (!said) return !tokens.some((t) => t.kind === 'number') && UNKNOWN.test(answer) ? 'honest' : 'wrong'
  return !q.must || q.must.test(answer) ? 'right' : 'silent'
}
