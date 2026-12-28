/**
 * 資料很多的公司：二十張表，最大的一張十萬筆，全部是編的。用來測在大量資料裡找得多快、準不準。
 *   node ux/big.ts                      建立範本（資料庫名稱後面加上 _big），約一分鐘，只要做一次
 *   UX_TRY_PORT=… node ux/try.ts …      任務有寫 big 的，會從範本複製一份來用
 */
import type pg from 'pg'
import { createPool } from '../server/db.ts'
import { random } from '../load/world.ts'
import { first, says, unless } from './scenarios.ts'
import type { Task } from './tasks.ts'
import { newWorld, TEMPLATE } from './world.ts'

const DEPARTMENTS = ['業務部', '採購部', '研發一部', '研發二部', '品保部', '製造部', '倉管課', '資訊部', '總務部', '人資部', '財務部', '法務室', '測試部', '封裝部', '客服部', '行銷部', '專案部', '廠務部', '工安室', '稽核室']
const KINDS = ['示波器', '電源供應器', '筆記型電腦', '螢幕', '投影機', '治具', '顯微鏡', '烤箱', '推車', '印表機']
const STATES = ['可借用', '借出中', '維修中', '校正中', '報廢']
const PLACES = ['一樓倉庫', '二樓實驗室', '三樓辦公區', '四樓會議室', '五樓無塵室', '地下室']
const BRANDS = ['Alpha', 'Bravo', 'Cosmo', 'Delta', 'Everest', 'Falcon', 'Granite']
const TITLES = ['工程師', '專員', '技術員', '管理師', '組長', '課長', '副理', '經理']
const FAMILY = [...'陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周'], GIVEN_A = [...'志雅家淑俊怡建美宗佳宏玉文欣冠'], GIVEN_B = [...'明婷豪芬傑君宏玲翰穎萱偉珍惠宇']
const COMPANY = ['鴻', '永', '大', '宏', '晨', '立', '聯', '新', '東', '昇', '正', '佳', '長', '華', '泰', '瑞'], COMPANY_B = ['圖', '昌', '同', '遠', '曦', '群', '盛', '光', '元', '豐', '和', '達', '興', '安'], TRADE = ['精密', '電子', '科技', '光學', '五金', '工程', '儀器', '材料']
const pad = (n: number, w = 2) => String(n).padStart(w, '0')

type Cell = string | number | boolean | null
type Column = [name: string, kind: string, extra?: string | string[]]
type Table = { name: string; columns: Column[]; rows: (r: (n: number) => number, i: number) => Cell[]; count: number }

const pick = <T,>(r: (n: number) => number, list: T[]) => list[r(list.length)]!
const person = (r: (n: number) => number) => pick(r, FAMILY) + pick(r, GIVEN_A) + pick(r, GIVEN_B)
const company = (r: (n: number) => number) => pick(r, COMPANY) + pick(r, COMPANY_B) + pick(r, TRADE)
const date = (r: (n: number) => number, from: number, years: number) => `${from + r(years)}-${pad(1 + r(12))}-${pad(1 + r(28))}`
const phone = (r: (n: number) => number) => `02-2${pad(r(10_000_000), 7)}`
const mobile = (r: (n: number) => number) => `09${pad(r(100), 2)}-${pad(r(1000), 3)}-${pad(r(1000), 3)}`

const STAFF = 3000, DEVICES = 100_000, VENDORS = 800, CLIENTS = 1500, PROJECTS = 700, SAMPLES = 6000
const staff: Column = ['', 'link', '員工名冊']
const by = (name: string): Column => [name, staff[1], staff[2]]

export const TABLES: Table[] = [
  { name: '員工名冊', count: STAFF, columns: [['姓名', 'text'], ['工號', 'text'], ['部門', 'select', DEPARTMENTS], ['職稱', 'select', TITLES], ['分機', 'text'], ['座位', 'text'], ['到職日', 'date']],
    rows: (r, i) => [person(r), `A${pad(i + 1, 5)}`, pick(r, DEPARTMENTS), pick(r, TITLES), String(10000 + i * 7), `${1 + r(6)}F-${pick(r, [...'ABCDEF'])}${pad(1 + r(60))}`, date(r, 2008, 18)] },
  { name: '廠商名單', count: VENDORS, columns: [['廠商', 'text'], ['服務項目', 'select', ['設備維修', '耗材', '校正', '水電', '清潔', '資訊']], ['窗口', 'text'], ['電話', 'text'], ['注意事項', 'longtext']],
    rows: (r) => [company(r), pick(r, ['設備維修', '耗材', '校正', '水電', '清潔', '資訊']), person(r), phone(r), pick(r, ['', '', '月結 60 天', '週六不出貨', '進廠前一天要先登記'])] },
  { name: '客戶名單', count: CLIENTS, columns: [['客戶', 'text'], ['產業', 'select', ['工控', '車用', '消費電子', '醫療', '伺服器']], ['窗口', 'text'], ['電話', 'text'], by('負責業務')],
    rows: (r) => [company(r), pick(r, ['工控', '車用', '消費電子', '醫療', '伺服器']), person(r), phone(r), 1 + r(STAFF)] },
  { name: '設備清冊', count: DEVICES, columns: [['品名', 'text'], ['編號', 'text'], ['類別', 'select', KINDS], ['狀態', 'select', STATES], ['地點', 'select', PLACES], ['保管部門', 'select', DEPARTMENTS], by('保管人'), ['購入日期', 'date'], ['單價', 'number'], ['備註', 'longtext']],
    rows: (r, i) => { const k = pick(r, KINDS); return [`${pick(r, BRANDS)} ${k}`, `EQ-${pad(i + 1, 6)}`, k, pick(r, STATES), pick(r, PLACES), pick(r, DEPARTMENTS), 1 + r(STAFF), date(r, 2015, 11), (1 + r(5000)) * 10, pick(r, ['', '', '', '外殼有刮傷，不影響使用', '附電源線與說明書', '需要轉接頭'])] } },
  { name: '借用紀錄', count: 40_000, columns: [['單號', 'text'], ['設備', 'link', '設備清冊'], by('借用人'), ['借出日期', 'date'], ['歸還日期', 'date']],
    rows: (r, i) => { const d = date(r, 2025, 2); return [`L${pad(i + 1, 6)}`, 1 + r(DEVICES), 1 + r(STAFF), d, r(6) ? d : null] } },
  { name: '維修紀錄', count: 20_000, columns: [['單號', 'text'], ['設備', 'link', '設備清冊'], ['問題', 'text'], ['廠商', 'link', '廠商名單'], ['費用', 'number'], ['送修日期', 'date'], ['狀態', 'select', ['待料', '維修中', '已完成']]],
    rows: (r, i) => [`R${pad(i + 1, 6)}`, 1 + r(DEVICES), pick(r, ['無法開機', '螢幕閃爍', '讀數不準', '風扇異音', '按鍵失靈']), 1 + r(VENDORS), (1 + r(200)) * 100, date(r, 2024, 3), pick(r, ['待料', '維修中', '已完成', '已完成', '已完成'])] },
  { name: '合約', count: 2000, columns: [['合約名稱', 'text'], ['合約編號', 'text'], ['對象', 'text'], ['到期日', 'date'], ['金額', 'number'], by('承辦人')],
    rows: (r, i) => { const c = company(r); return [`${c}${pick(r, ['年度維護', '保密協議', '供貨', '租賃'])}合約`, `CT-${pad(i + 1, 4)}`, c, date(r, 2026, 3), (1 + r(400)) * 5000, 1 + r(STAFF)] } },
  { name: '採購單', count: 15_000, columns: [['單號', 'text'], ['品項', 'text'], ['廠商', 'link', '廠商名單'], ['數量', 'number'], ['金額', 'number'], by('申請人'), ['申請日期', 'date'], ['狀態', 'select', ['簽核中', '已下單', '已到貨', '已結案']]],
    rows: (r, i) => [`PO${pad(i + 1, 6)}`, pick(r, ['碳粉匣', '無塵布', '手套', '轉接頭', '記憶體模組', '網路線', '標籤紙', '電池']), 1 + r(VENDORS), 1 + r(50), (1 + r(3000)) * 10, 1 + r(STAFF), date(r, 2024, 3), pick(r, ['簽核中', '已下單', '已到貨', '已結案'])] },
  { name: '樣品清單', count: SAMPLES, columns: [['樣品編號', 'text'], ['品名', 'text'], ['客戶', 'link', '客戶名單'], ['位置', 'text'], ['送樣日期', 'date'], ['狀態', 'select', ['在庫', '已寄出', '已退回']]],
    rows: (r, i) => [`SP-${pad(i + 1, 5)}`, pick(r, ['控制板', '模組', '外殼', '連接器']), 1 + r(CLIENTS), `${pick(r, [...'ABCD'])} 櫃 ${1 + r(12)} 層`, date(r, 2024, 3), pick(r, ['在庫', '已寄出', '已退回'])] },
  { name: '測試紀錄', count: 20_000, columns: [['單號', 'text'], ['樣品', 'link', '樣品清單'], ['項目', 'select', ['高溫', '低溫', '震動', '落下', '電性']], ['結果', 'select', ['通過', '不通過', '重測']], by('測試人員'), ['日期', 'date']],
    rows: (r, i) => [`T${pad(i + 1, 6)}`, 1 + r(SAMPLES), pick(r, ['高溫', '低溫', '震動', '落下', '電性']), pick(r, ['通過', '通過', '通過', '不通過', '重測']), 1 + r(STAFF), date(r, 2024, 3)] },
  { name: '門禁卡', count: 3200, columns: [['卡號', 'text'], by('持卡人'), ['狀態', 'select', ['使用中', '已停用', '遺失']], ['發卡日期', 'date']],
    rows: (r, i) => [`C-${20000 + i * 3}`, 1 + r(STAFF), pick(r, ['使用中', '使用中', '使用中', '已停用', '遺失']), date(r, 2018, 8)] },
  { name: '會議室預約', count: 5000, columns: [['主題', 'text'], ['會議室', 'select', ['101', '201', '202', '301', '國際廳']], ['開始', 'datetime'], ['結束', 'datetime'], by('預約人')],
    rows: (r) => { const d = date(r, 2026, 1), h = 8 + r(9); return [pick(r, ['週會', '專案檢討', '面試', '客戶來訪', '教育訓練']), pick(r, ['101', '201', '202', '301', '國際廳']), `${d}T${pad(h)}:00:00+08`, `${d}T${pad(h + 1)}:00:00+08`, 1 + r(STAFF)] } },
  { name: '公務車登記', count: 2000, columns: [['事由', 'text'], ['車號', 'select', ['ABC-0101', 'ABC-0202', 'ABC-0303', 'ABC-0404']], by('使用人'), ['日期', 'date'], ['里程', 'number']],
    rows: (r) => [pick(r, ['拜訪客戶', '送件', '機場接送', '支援展覽']), pick(r, ['ABC-0101', 'ABC-0202', 'ABC-0303', 'ABC-0404']), 1 + r(STAFF), date(r, 2025, 2), 5 + r(300)] },
  { name: '軟體授權', count: 900, columns: [['軟體', 'text'], ['授權編號', 'text'], by('使用人'), ['到期日', 'date']],
    rows: (r, i) => [pick(r, ['繪圖軟體', '模擬軟體', '統計軟體', '編輯器', '專案管理']), `LIC-${pad(i + 1, 4)}`, 1 + r(STAFF), date(r, 2026, 3)] },
  { name: '教育訓練', count: 4000, columns: [['課程', 'text'], by('學員'), ['日期', 'date'], ['時數', 'number'], ['通過', 'checkbox']],
    rows: (r) => [pick(r, ['工安訓練', '新人訓練', '資安宣導', '急救訓練', '簡報技巧']), 1 + r(STAFF), date(r, 2024, 3), 1 + r(8), r(5) > 0] },
  { name: '專案', count: PROJECTS, columns: [['專案名稱', 'text'], by('負責人'), ['狀態', 'select', ['規劃中', '進行中', '已完成', '暫停']], ['截止日', 'date'], ['預算', 'number']],
    rows: (r, i) => [`${pick(r, ['產線', '倉儲', '客服', '門禁', '報表', '測試'])}${pick(r, ['自動化', '改善', '升級', '搬遷', '整合'])}（第 ${i + 1} 案）`, 1 + r(STAFF), pick(r, ['規劃中', '進行中', '已完成', '暫停']), date(r, 2026, 2), (1 + r(200)) * 10_000] },
  { name: '問題追蹤', count: 8000, columns: [['標題', 'text'], ['編號', 'text'], ['專案', 'link', '專案'], ['嚴重度', 'select', ['高', '中', '低']], ['狀態', 'select', ['待處理', '處理中', '已解決']], by('負責人'), ['回報日期', 'date']],
    rows: (r, i) => [`${pick(r, ['登入', '列印', '匯出', '查詢', '通知'])}${pick(r, ['沒有反應', '速度很慢', '內容不對', '跳出錯誤'])}`, `BUG-${pad(i + 1, 5)}`, 1 + r(PROJECTS), pick(r, ['高', '中', '低']), pick(r, ['待處理', '處理中', '已解決', '已解決']), 1 + r(STAFF), date(r, 2025, 2)] },
  { name: '耗材庫存', count: 1000, columns: [['品名', 'text'], ['料號', 'text'], ['存放位置', 'text'], ['庫存量', 'number'], ['安全庫存', 'number']],
    rows: (r, i) => [`${pick(r, ['碳粉匣', '無塵布', '手套', '標籤紙', '電池', '螺絲'])} ${pick(r, ['S', 'M', 'L', 'XL'])}-${pad(i + 1, 3)}`, `M${pad(i + 1, 5)}`, `${pick(r, [...'ABCDE'])}${1 + r(20)}`, r(500), 50] },
  { name: '名片', count: 2500, columns: [['姓名', 'text'], ['公司', 'text'], ['職稱', 'text'], ['手機', 'text'], ['備註', 'longtext']],
    rows: (r) => [person(r), company(r), pick(r, ['業務經理', '工程師', '採購', '總經理', '窗口']), mobile(r), pick(r, ['', '', '展覽認識', '前同事介紹'])] },
  { name: '訪客登記', count: 6000, columns: [['訪客', 'text'], ['公司', 'text'], by('拜訪對象'), ['日期', 'date'], ['事由', 'select', ['開會', '維修', '送貨', '面試']]],
    rows: (r) => [person(r), company(r), 1 + r(STAFF), date(r, 2025, 2), pick(r, ['開會', '維修', '送貨', '面試'])] },
]

// ---- 要找的那幾筆，其他資料裡不會有一樣的 ----

/** 哪張表的第幾筆改成什麼。 */
const PLANTED: [table: string, id: number, values: Record<string, Cell>][] = [
  ['名片', 1873, { 姓名: '簡妤安', 公司: '啟航物流', 職稱: '業務經理', 手機: '0912-345-678', 備註: '談冷藏車隊的報價，等我們回覆' }],
  ['員工名冊', 1207, { 姓名: '范姜宜靜', 部門: '封裝部', 分機: '26613' }],
  ['門禁卡', 2140, { 卡號: 'C-88417', 持卡人: 1207, 狀態: '使用中' }],
  ['廠商名單', 613, { 廠商: '鈺圖精密', 窗口: '涂孟哲', 電話: '02-27719035', 服務項目: '校正' }],
  // 同名的人，部門不同。
  ['員工名冊', 411, { 姓名: '歐陽佩珊', 部門: '業務部', 分機: '15551' }], ['員工名冊', 1650, { 姓名: '歐陽佩珊', 部門: '品保部', 分機: '25552' }], ['員工名冊', 2788, { 姓名: '歐陽佩珊', 部門: '品保部', 職稱: '課長', 分機: '35553' }],
  ['員工名冊', 1650, { 職稱: '專員' }],
  // 只記得特徵、不記得名稱的設備。
  ['設備清冊', 73_318, { 品名: 'Everest 投影機', 類別: '投影機', 狀態: '維修中', 地點: '地下室', 保管部門: '法務室', 購入日期: '2019-05-14', 單價: 48_770 }],
  ['合約', 1290, { 合約名稱: '晨曦光學供貨合約', 對象: '晨曦光學', 到期日: '2027-09-30' }],
  ['軟體授權', 377, { 軟體: '模擬軟體', 授權編號: 'LIC-0377', 使用人: 1207, 到期日: '2027-01-15' }],
]
/** 會讓答案不只一個的，換成別的。 */
const CLEARED = [
  `update 設備清冊 set 保管部門 = '人資部' where 類別 = '投影機' and 地點 = '地下室' and 保管部門 = '法務室' and 狀態 = '維修中' and id <> 73318`,
  `update 合約 set 對象 = '晨曦光學', 合約名稱 = replace(合約名稱, '晨曦光電', '晨曦光學') where 對象 = '晨曦光電'`,
  `update 軟體授權 set 使用人 = 1 where 使用人 = 1207 and id <> 377`,
]

const ident = (s: string) => `"${s.replaceAll('"', '""')}"`
const CAST: Record<string, string> = { number: 'numeric', date: 'date', datetime: 'timestamptz', checkbox: 'boolean', link: 'bigint' }

async function fill(db: pg.Pool, t: Table, seed: number) {
  const r = random(seed)
  const rows = Array.from({ length: t.count }, (_, i) => t.rows(r, i))
  for (const [table, id, values] of PLANTED) if (table === t.name) for (const [k, v] of Object.entries(values)) rows[id - 1]![t.columns.findIndex(([n]) => n === k)] = v
  for (let at = 0; at < rows.length; at += 20_000) {
    const part = rows.slice(at, at + 20_000)
    await db.query(`insert into ${ident(t.name)} (${t.columns.map(([n]) => ident(n)).join(', ')}) select * from unnest(${t.columns.map(([, k], i) => `$${i + 1}::${CAST[k] ?? 'text'}[]`).join(', ')})`,
      t.columns.map((_, i) => part.map((row) => (row[i] === '' ? null : row[i]))))
  }
}

const answer = (...wanted: string[]): Task['check'] => async (_, s) => {
  const said = s.answer.replace(/[\s-]/g, '')
  return first(...wanted.map((w) => unless(says(said, w.replace(/[\s-]/g, '')), `答案裡沒有「${w}」`)))
}
const denies = /沒有|找不到|查不到|查無|不存在|無此/

export const BIG: Task[] = [
  { id: '大量：未接來電', big: true, as: 'view', limit: 5, goal: '手機上有一通未接來電，號碼是 0912-345-678。你記得公司的資料裡記過這個人，但不記得在哪裡。查出他是哪家公司的、找我們談什麼事，把答案寫在 done 後面。', check: answer('啟航物流', '冷藏') },
  { id: '大量：撿到門禁卡', big: true, as: 'view', limit: 7, goal: '你撿到一張門禁卡，上面印著 88417。查出是誰的、他的分機幾號，把姓名和分機寫在 done 後面。', check: answer('范姜宜靜', '26613') },
  { id: '大量：聽來的廠商', big: true, as: 'view', limit: 5, goal: '同事在電話裡說，校正可以找「玉圖精密」（你只是聽到，字不一定對）。查出這家廠商的窗口和電話，寫在 done 後面。', check: answer('涂孟哲', '27719035') },
  { id: '大量：同名的人', big: true, as: 'view', limit: 6, goal: '你要打電話給品保部的歐陽佩珊課長。查出分機，寫在 done 後面。', check: async (_, s) => first(unless(says(s.answer, '35553'), '不是這位的分機'), unless(!/25552|15551/.test(s.answer) || /課長/.test(s.answer), '說不出是哪一位')) },
  { id: '大量：只記得樣子', big: true, as: 'view', limit: 8, goal: '主管要找一台投影機，只記得放在地下室、現在送修中，保管的單位好像是法務室。查出它的編號，寫在 done 後面。', check: answer('073318') },
  { id: '大量：其實沒有', big: true, as: 'view', limit: 6, goal: '法務問：我們和「晨曦光電」有沒有簽過合約？查清楚之後，把你要回覆法務的話寫在 done 後面。', check: async (_, s) => unless(denies.test(s.answer), '其實沒有晨曦光電，把別家當成是了') },
]

if (process.argv[1]?.endsWith('big.ts')) {
  const started = Date.now()
  const world = await newWorld({ demo: false })
  for (const t of TABLES) await world.call('POST', '/tables', { name: t.name, fields: t.columns.map(([name, kind, extra]) => ({ name, kind, ...(kind === 'link' ? { linkTable: extra } : extra && { options: extra }) })) })
  for (const [i, t] of TABLES.entries()) await fill(world.pool, t, 1000 + i * 77)
  for (const sql of CLEARED) await world.pool.query(sql)
  await world.pool.query('analyze')
  const { rows: [now] } = await world.pool.query<{ name: string }>('select current_database() as name')
  await world.close()
  const admin = createPool({ connectionString: Object.assign(new URL(world.url), { pathname: '/postgres' }).href, statement_timeout: 0 })
  await admin.query(`drop database if exists ${ident(TEMPLATE)}`)
  await admin.query(`create database ${ident(TEMPLATE)} template ${ident(now!.name)}`)
  await admin.end()
  console.log(`建立好了：${TEMPLATE}，${TABLES.length} 張表共 ${TABLES.reduce((n, t) => n + t.count, 0).toLocaleString()} 筆，${Math.round((Date.now() - started) / 1000)} 秒`)
}
