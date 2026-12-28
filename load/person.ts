import { type Browser, canEdit, DEPARTMENTS, isLimited, KINDS, PLACES, ROWS, STAFF, staffName, STATES } from './world.ts'

/** 一位正在使用的同事，以及他在畫面上會做的事；每件事送出的請求和瀏覽器一樣。 */
export interface Person {
  browser: Browser
  db: string
  editor: boolean
  limited: boolean
  /** 上一次看到的資料，接著點開或修改的從這裡挑。 */
  rows: { id: string; values: Record<string, any> }[]
  /** 自己改過的資料最後應該是什麼，結束時核對。 */
  wrote: Map<string, Record<string, unknown>>
  /** 自己新增、還沒刪除的。 */
  added: string[]
  count: number
}

const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!
const table = (p: Person, name = '設備') => `/databases/${p.db}/tables/${encodeURIComponent(name)}`
const today = () => new Date().toLocaleDateString('sv', { timeZone: 'Asia/Taipei' })
const clock = () => ({ today: today(), timeZone: 'Asia/Taipei' })
const all = { match: 'all', filters: [] as object[], sorts: [] as object[], search: '', limit: 100, offset: 0 }

const query = async (p: Person, q: object, name = '設備') => {
  const page = await p.browser.send('POST', `${table(p, name)}/query`, { ...all, ...q, clock: clock() })
  if (name === '設備' && page.rows.length) p.rows = page.rows
  p.count = page.total
  return page
}
const expect = (ok: boolean, message: string) => { if (!ok) throw new Error(`結果不對：${message}`) }
const reminders = (p: Person) => p.browser.send('POST', `/databases/${p.db}/reminders`, clock())

/** 打開 tabloom：登入狀態、資料庫、表格，再同時讀第一頁與提醒。 */
export async function open(browser: Browser, i: number): Promise<Person> {
  const p: Person = { browser, db: '', editor: canEdit(i), limited: isLimited(i), rows: [], wrote: new Map(), added: [], count: 0 }
  await start(p)
  return p
}
async function start(p: Person) {
  await p.browser.send('GET', '/me')
  p.db = (await p.browser.send('GET', '/databases'))[0].id
  await p.browser.send('GET', `/databases/${p.db}/tables`)
  await Promise.all([query(p, {}), reminders(p)])
  expect(p.rows.length === 100, '第一頁應該有 100 筆')
}

const change = async (p: Person, body: object) => {
  const result = await p.browser.send('POST', `${table(p)}/changes`, body)
  await reminders(p)
  return result
}

/** weight 是相對的次數。edits 要有修改的權限。slow 是使用者本來就會等的整批工作，另外列出。 */
export const ACTIONS: Record<string, { weight: number; edits?: boolean; slow?: boolean; run: (p: Person) => Promise<unknown> }> = {
  打開: { weight: 6, run: start },
  搜尋一個詞: { weight: 14, run: async (p) => {
    const word = pick([...KINDS, 'Alpha', 'granite', `EQ0${Math.floor(Math.random() * 1000)}`, '轉接頭', '陳雅'])
    const page = await query(p, { search: word })
    expect(page.rows.length > 0 || p.limited || word.startsWith('EQ') || word === '陳雅', `找不到「${word}」`)
  } },
  找所有表格: { weight: 6, run: async (p) => {
    const { how } = await p.browser.send('POST', `/databases/${p.db}/find`, { text: pick([staffName(Math.floor(Math.random() * STAFF)), `EQ0${Math.floor(Math.random() * 10_000)}`, `Alpha ${pick(KINDS)}`]) })
    expect(!!how, '找所有表格')
  } },
  找打錯的字: { weight: 1, run: (p) => p.browser.send('POST', `/databases/${p.db}/find`, { text: pick(['陣雅婷', '示波氣', '林之明 投影']) }) },
  縮小的建議: { weight: 10, run: (p) => p.browser.send('POST', `${table(p)}/narrow`, { match: 'all', filters: [], search: pick(KINDS), clock: clock() }) },
  釘選與最近看過: { weight: 6, run: (p) => p.browser.send('POST', `/databases/${p.db}/shelf`, { recent: p.rows.slice(0, 12).map(({ id }) => ({ table: '設備', row: id })) }) },
  要處理的: { weight: 1, edits: true, slow: true, run: async (p) => {
    await p.browser.send('GET', `/databases/${p.db}/news`)
    for (const name of ['設備', '人員', '部門', '借用']) await p.browser.send('POST', `${table(p, name)}/suspects`, {})
  } },
  搜尋兩個詞: { weight: 6, run: (p) => query(p, { search: `${pick(KINDS)} ${pick(DEPARTMENTS)}` }) },
  搜尋不存在的: { weight: 2, run: async (p) => expect((await query(p, { search: '不存在的東西' })).total === 0, '不應該找到') },
  找所有表格: { weight: 6, run: (p) => p.browser.send('POST', `/databases/${p.db}/find`, { text: pick(['9995', '維修中', '陳雅', `${pick(KINDS)} ${pick(PLACES)}`, '不存在的東西']) }) },
  縮小範圍: { weight: 3, run: (p) => p.browser.send('POST', `${table(p)}/narrow`, { match: 'all', filters: [], search: pick(KINDS), clock: clock() }) },
  篩選: { weight: 8, run: async (p) => {
    const state = pick(STATES)
    const page = await query(p, { filters: [{ field: '狀態', op: 'is', value: state }, { field: '單價', op: 'gt', value: '20000' }] })
    expect(page.rows.every((r: any) => r.values['單價'] > 20000), '篩選')
  } },
  篩選連結: { weight: 4, run: (p) => query(p, { filters: [{ field: '保管人', op: 'contains', value: '陳' }, { field: '地點', op: 'is', value: pick(PLACES) }] }) },
  排序: { weight: 5, run: (p) => query(p, { sorts: [{ field: pick(['名稱', '單價', '下次校正', '小計']), desc: Math.random() < 0.5 }] }) },
  依連結排序: { weight: 2, run: (p) => query(p, { sorts: [{ field: '保管人', desc: false }] }) },
  依統計排序: { weight: 1, run: (p) => query(p, { sorts: [{ field: '借用次數', desc: true }] }) },
  下一頁: { weight: 8, run: (p) => query(p, { offset: 100 * Math.floor(Math.random() * 10) }) },
  最後一頁: { weight: 2, run: (p) => query(p, { offset: p.limited ? 0 : Math.floor((ROWS - 1) / 100) * 100 }) },
  分組與合計: { weight: 4, run: (p) => query(p, { group: pick(['狀態', '類別', '地點']), totals: { 單價: 'sum', 數量: 'avg' } }) },
  依部門分兩層: { weight: 2, run: (p) => query(p, { group: '部門', subgroup: '狀態', folded: true, totals: { 小計: 'sum' } }) },
  圖表: { weight: 3, run: (p) => p.browser.send('POST', `${table(p)}/chart`, { match: 'all', filters: [], search: '', by: pick(['類別', '部門', '購入日期']), chart: { every: 'month', total: { op: 'sum', field: '單價' } }, clock: clock() }) },
  看板: { weight: 2, run: (p) => Promise.all(STATES.map((s) => query(p, { limit: 50, within: [{ field: '狀態', op: 'is', value: s }] }))) },
  看提醒的檢視: { weight: 3, run: (p) => query(p, { filters: [{ field: '下次校正', op: 'within', value: '30' }], sorts: [{ field: '下次校正', desc: false }] }) },
  點開一筆: { weight: 12, run: async (p) => {
    const { id } = pick(p.rows)
    await Promise.all([p.browser.send('GET', `${table(p)}/rows/${id}/backlinks`), p.browser.send('GET', `${table(p)}/rows/${id}/history`)])
  } },
  看另一張表: { weight: 4, run: (p) => query(p, {}, pick(['人員', '部門', '借用'])) },
  問問看: { weight: 2, run: (p) => p.browser.send('POST', `/databases/${p.db}/ask`, { question: `${pick(KINDS)} ${pick(PLACES)} 可借用的有哪些`, clock: clock() }) },
  挑選連結: { weight: 3, edits: true, run: (p) => p.browser.send('GET', `${table(p, '人員')}/choices?search=${encodeURIComponent(pick(['', '陳', '林', '雅']))}`) },
  改一格: { weight: 14, edits: true, run: async (p) => {
    const { id } = pick(p.rows)
    const values = pick([{ 備註: `改於 ${Date.now()}` }, { 狀態: pick(STATES) }, { 數量: String(1 + Math.floor(Math.random() * 50)) }])
    const { rows } = await change(p, { update: [{ id, values }] })
    expect(Object.entries(values).every(([k, v]) => rows[0].values[k] === v), '修改後的內容')
    p.wrote.set(id, { ...p.wrote.get(id), ...values })
  } },
  新增一筆: { weight: 4, edits: true, run: async (p) => {
    // 沒填部門的資料，只看得到自己部門的人存不進去。
    if (p.limited) return
    const row = await p.browser.send('POST', `${table(p)}/rows`, { values: { 編號: `NEW${Date.now()}`, 名稱: `壓力測試 ${Math.random()}`, 狀態: pick(STATES), 數量: '1', 單價: '100' } })
    p.added.push(row.id)
    await reminders(p)
  } },
  刪除再復原: { weight: 2, edits: true, run: async (p) => {
    const { id } = pick(p.rows)
    const { undo } = await change(p, { remove: [id] })
    await change(p, { restore: undo.restore })
  } },
  刪掉自己新增的: { weight: 3, edits: true, run: async (p) => {
    const id = p.added.shift()
    if (id) await change(p, { remove: [id] })
  } },
  找出可疑的: { weight: 1, edits: true, slow: true, run: (p) => p.browser.send('POST', `${table(p)}/suspects`, {}) },
  整批改一百筆: { weight: 1, edits: true, slow: true, run: (p) => change(p, { update: p.rows.map(({ id }) => ({ id, values: { 盤點過: true } })) }) },
  下載: { weight: 1, slow: true, run: async (p) => {
    const csv: string = await p.browser.send('POST', `${table(p)}/export`, { match: 'all', filters: [{ field: '類別', op: 'is', value: pick(KINDS) }], sorts: [], search: '', fields: ['編號', '名稱', '部門', '單價'], ...clock() })
    expect(csv.split('\n').length > 10, '下載的內容')
  } },
}
