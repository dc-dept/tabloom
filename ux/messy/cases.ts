// 第一組雜亂的檔案。每一份都是真的會收到的樣子：好幾種問題同時出現。
import { DATA } from './data.ts'
import { lay, MESS as m, type Mess, type Sheet, type Style } from './sheet.ts'

export interface Case { name: string; as: 'xlsx' | 'csv' | 'big5' | 'semicolon' | 'utf16' | 'paste'; sheets: Sheet[]; /** 答案在哪一張。 */ sheet: Sheet; /** 檔案裡其他要讓人知道的東西。 */ extras: string[] }

export const cases: Case[] = []
type Styles = Record<string, Style | Style[]>
function add(name: string, data: keyof typeof DATA, styles: Styles, mess: Mess[], as: Case['as'] = 'xlsx') {
  const sheet = lay(DATA[data], styles)
  for (const change of mess) change(sheet)
  cases.push({ name, as, sheets: [sheet], sheet, extras: sheet.extras })
}
/** 多張工作表；答案在 at。 */
function book(name: string, sheets: Sheet[], at: number, extras: string[] = []) {
  cases.push({ name, as: 'xlsx', sheets, sheet: sheets[at]!, extras: [...sheets[at]!.extras, ...extras] })
}
const made = (data: keyof typeof DATA, styles: Styles = {}, ...mess: Mess[]) => { const s = lay(DATA[data], styles); mess.forEach((x) => x(s)); return s }
const plain = (name: string, rows: Sheet['rows']): Sheet => ({ ...lay({ header: [], kinds: [], rows: [] }), name, rows })

// ---- 標題、說明與位置 ----
add('大標題跨欄置中', 'equipment', {}, [m.title('113 年度設備清單')])
add('大標題沒有合併', 'equipment', {}, [m.title('設備清單', false)])
add('大標題加製表資訊', 'expenses', {}, [m.meta('製表日期：2025/4/1', null, '製表人：黃詩涵'), m.title('第一季零用金')])
add('標題後空兩列', 'contacts', {}, [m.blank(2), m.title('公司通訊錄')])
add('從 C4 開始', 'stock', {}, [m.offset(3, 2)])
add('從 B2 開始又有標題', 'vehicles', {}, [m.title('公務車清冊'), m.offset(1, 1)])
add('中間多一欄空白', 'contracts', {}, [m.spacer('起始日')])
add('資料中間空一列', 'issues', {}, [m.gap(3)])
add('兩行標題都合併', 'training', {}, [m.title('（單位：人）'), m.title('教育訓練時程表')])
add('標題列前有三行說明', 'donors', { 生日: 'slash' }, [m.meta('填寫說明：每人一列，勿合併儲存格'), m.meta('有問題請洽總務部'), m.meta('更新時間 2026/8/1')])

// ---- 後面的合計、說明、簽核 ----
add('最後一列合計', 'expenses', {}, [m.total('合計', '金額', '稅額')])
add('總計前有空格', 'budget', {}, [m.total('總　計', '1月', '2月', '3月', '4月', '5月', '6月')])
add('沒寫合計，只有加總的數字', 'equipment', {}, [m.total('', '數量')])
add('後面有備註', 'stock', {}, [m.foot([], ['備註：低於安全存量請通知採購'], ['※ 盤點日為每月最後一個工作日'])])
add('後面有簽核欄', 'expenses', { 金額: 'comma' }, [m.total('合計', '金額'), m.foot([], ['製表：', null, '覆核：', null, '核准：'])])
add('每組小計加總計', 'equipment', {}, [m.subtotals('類別', '數量'), m.custom((s) => { s.rows.push(['總計', null, null, null, null, 53]); s.extras.push('總計', '53') })])
add('最後一列寫共幾人', 'contacts', {}, [m.custom((s) => { s.rows.push(['共 7 人']); s.extras.push('共 7 人') })])
add('標題、合計、備註都有', 'contracts', { 金額: 'nt' }, [m.total('合計', '金額'), m.title('合約總表'), m.foot(['註：金額均含稅'])])

// ---- 合併的儲存格 ----
add('部門上下合併', 'contacts', {}, [m.mergeSame('部門')])
add('兩欄都上下合併', 'equipment', {}, [m.mergeSame('類別', '保管人')])
add('合併加大標題', 'stock', {}, [m.mergeSame('倉別'), m.title('庫存盤點表')])
add('合併的日期', 'equipment', {}, [m.mergeSame('購入日期')])
add('組名只寫第一筆，沒有合併', 'contacts', {}, [m.onlyFirst('部門')])
add('貼上：合併的部門', 'contacts', {}, [m.onlyFirst('部門')], 'paste')
add('合併、標題與民國日期', 'contacts', { 到職日: 'roc' }, [m.mergeSame('部門'), m.title('人員清冊')])

// ---- 欄位名稱有好幾列 ----
add('兩列欄位名稱', 'budget', {}, [m.twoRowHead({ 第一季: ['1月', '2月', '3月'], 第二季: ['4月', '5月', '6月'] })])
add('兩列欄位名稱，沒有合併', 'budget', {}, [m.twoRowHead({ 第一季: ['1月', '2月', '3月'], 第二季: ['4月', '5月', '6月'] }, false)])
add('兩列欄位名稱加標題', 'contacts', {}, [m.twoRowHead({ 聯絡方式: ['分機', '手機', 'Email'] }), m.title('通訊錄')])
add('兩列欄位名稱，貼上', 'contracts', {}, [m.twoRowHead({ 合約期間: ['起始日', '到期日'] })], 'paste')
add('欄位名稱下面一列單位', 'equipment', {}, [m.units({ 數量: '(台)', 單價: '(元)' })])
add('兩列欄位名稱加合計', 'stock', {}, [m.twoRowHead({ 存量: ['庫存量', '安全存量'] }), m.total('合計', '存量 庫存量')])
add('中英對照的兩列', 'vehicles', {}, [m.custom((s) => {
  const en = ['Plate', 'Type', 'Dept', 'Mileage', 'Last', 'Next', 'Status']
  s.rows.splice(1, 0, en)
  s.want.header = s.want.header.map((h, i) => `${h} ${en[i]}`)
  s.top++
})])
add('欄位名稱裡有換行', 'equipment', {}, [m.head({ 存放地點: '存放\n地點', 購入日期: '購入\n日期', 單價: ['單價\n(含稅)', '單價(含稅)'] })])
add('欄位名稱用空格對齊', 'contacts', {}, [m.head({ 部門: '部　門', 姓名: '姓　名', 分機: '分  機' })])

// ---- 分組的列 ----
add('組名單獨一列', 'contacts', {}, [m.sections('部門', { name: '分組' })])
add('組名單獨一列，有寫是什麼', 'contacts', {}, [m.sections('部門', { text: (g) => `部門：${g}` })])
add('組名沒有合併', 'stock', {}, [m.sections('倉別', { merged: false, name: '分組' })])
add('每組各有欄位名稱', 'equipment', {}, [m.sections('類別', { repeat: true, name: '分組' })])
add('每 3 列重複欄位名稱', 'contacts', {}, [m.repeatHead(3)])
add('重複的欄位名稱加標題', 'issues', {}, [m.repeatHead(2), m.title('問題追蹤表')])

// ---- 日期 ----
const date = (name: string, style: Style | Style[], data: 'equipment' | 'stock' | 'contacts' | 'vehicles' | 'contracts' | 'expenses' | 'donors' | 'issues', as: Case['as'] = 'xlsx') => {
  const { header, kinds } = DATA[data]
  add(name, data, Object.fromEntries(header.filter((_, i) => kinds[i] === 'date').map((h) => [h, style])), [], as)
}
date('民國日期 113/5/1', 'roc', 'equipment')
date('民國日期 113.05.01', 'rocDots', 'contacts')
date('民國 113 年 5 月 1 日', 'rocLong', 'contracts')
date('113年5月1日', 'rocShort', 'vehicles')
date('民國七碼 1130501', 'rocDigits', 'donors')
date('民國七碼存成數字', 'rocNumber', 'expenses')
date('民國格式的真日期', 'rocFormat', 'stock')
date('2024.5.1', 'dots', 'issues')
date('2024年5月1日', 'long', 'vehicles')
date('八碼 20240501', 'digits', 'equipment')
date('八碼存成數字', 'digitsNumber', 'contracts')
date('日期後面有星期', 'weekday', 'expenses')
date('英文月份', 'english', 'contracts')
date('1-May-2024', 'dayMonth', 'equipment')
date('真日期混民國文字', ['date', 'roc'], 'contacts')
date('五種寫法混在一起', ['date', 'roc', 'dots', 'long', 'rocLong'], 'equipment')
date('全形的日期', 'wideDate', 'stock')
date('日在前面 14/05/2024', 'dayFirst', 'equipment')
date('月在前面 5/14/2024', 'monthFirst', 'equipment')
add('日期有一格待確認', 'vehicles', { 上次保養: 'slash', 下次保養: 'slash' }, [m.put('下次保養', 1, '待確認', '待確認'), m.custom((s) => s.want.rows.forEach((r) => { if (r[5] !== '待確認') r[5] = r[5]!.split('-').map(Number).join('/') })), m.kind('下次保養', 'text')])
add('日期有幾格是橫線', 'contracts', { 到期日: 'roc' }, [m.put('到期日', 1, '-', null), m.put('到期日', 3, '無', null)])
add('時間寫上午下午', 'training', { 開始時間: 'noon' }, [])
add('時間寫 PM', 'training', { 開始時間: 'pm' }, [])
add('民國日期加時間', 'training', { 開始時間: 'rocTime' }, [m.title('訓練時程')])
add('民國日期、星期與時間', 'training', { 開始時間: 'weekdayTime' }, [])

// ---- 數字 ----
add('NT$ 與千分位', 'equipment', { 單價: 'nt' }, [])
add('$ 與千分位', 'expenses', { 金額: 'dollar', 稅額: 'dollar' }, [])
add('數字後面有元', 'contracts', { 金額: 'yuan' }, [m.custom((s) => { s.extras.push('元') })])
add('全形數字', 'stock', { 庫存量: 'wide', 安全存量: 'wide' }, [])
add('數字前後有空白', 'budget', { '1月': 'spaced', '2月': 'spaced' }, [])
add('0 寫成橫線', 'budget', { '1月': 'zeroDash', '3月': 'zeroDash', '5月': 'zeroDash' }, [m.title('預算表')])
add('金額混合寫法', 'expenses', { 金額: ['number', 'comma', 'nt', 'ntSpace', 'dollar'] }, [])
add('數量後面有單位', 'equipment', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { s.rows[i + 1]![5] = `${r[5]} 台` }); s.extras.push('台') })])
add('會計用括號表示負數', 'budget', {}, [m.put('3月', 0, '(1,200)', '-1200'), m.put('3月', 1, '△500', '-500'), m.put('3月', 2, '-3,000', '-3000')])
add('百分比的文字', 'training', {}, [m.custom((s) => {
  s.rows[0]!.push('出席率'); s.want.header.push('出席率'); s.want.kinds.push('number')
  const v = ['95%', '100%', '87.5%', '60%', '0%']
  s.want.rows.forEach((r, i) => { s.rows[i + 1]!.push(v[i]!); r.push(String(Number.parseFloat(v[i]!) / 100)) })
})])
add('公式算不出來', 'expenses', {}, [m.put('稅額', 2, { v: '#DIV/0!', formula: 'D4/0' }, null), m.custom((s) => { s.extras.push('#DIV/0!') })])

// ---- 勾選與文字 ----
add('打勾或空白', 'donors', { 會員: 'tick' }, [])
add('寫 V 或空白', 'expenses', { 已核銷: 'letterV' }, [m.title('核銷清單')])
add('圈與叉', 'donors', { 會員: 'circle' }, [])
add('方框', 'expenses', { 已核銷: 'box' }, [])
add('文字前後有全形空白', 'contacts', { 姓名: 'padded', 部門: 'nbsp' }, [])
add('格子裡有換行', 'donors', {}, [m.put('地址', 0, '台中市西區\n示範路 12 號', '台中市西區\n示範路 12 號'), m.kind('地址', 'longtext')])
add('料號用格式補零', 'stock', { 料號: 'leadingZero' }, [])
add('手機掉了開頭的 0', 'contacts', { 手機: 'lostZero' }, [])

// ---- 看得到、但不在格子裡的東西 ----
add('有附註', 'equipment', {}, [m.note('設備名稱', 1, '燈泡已於三月更換'), m.note('保管人', 3, '七月起改由新同仁保管')])
add('用顏色標示', 'issues', {}, [m.fill('問題描述', 0), m.fill('處理狀態', 3)])
add('劃掉的資料', 'contacts', {}, [m.strike('姓名', 2)])
add('超連結', 'contracts', {}, [m.link('合約名稱', 0, 'https://docs.example.com/c2024-01'), m.link('合約名稱', 2, 'https://docs.example.com/c2024-03')])
add('插入的圖片', 'equipment', {}, [m.images(3)])
add('隱藏的列與欄', 'contacts', {}, [m.hideRows(2, 3), m.hideColumn('手機')])

// ---- 好幾張工作表、好幾份表格 ----
book('隱藏的工作表', [made('equipment'), { ...made('contacts'), name: '舊資料', hidden: true }], 0, ['舊資料'])
book('第一張是說明', [plain('說明', [['填寫說明'], ['1. 每人一列'], ['2. 日期請填西元年']]), { ...made('contacts'), name: '名冊' }], 1, ['說明'])
book('第二張也有資料', [{ ...made('expenses'), name: '費用' }, { ...made('vehicles'), name: '車輛' }], 0, ['車輛'])
add('下面還有另一份表格', 'equipment', {}, [m.foot([], [], ['保管人', '分機'], ['林佩蓉', '2201'], ['陳柏宇', '3101'])])
add('旁邊還有另一份表格', 'contacts', {}, [m.custom((s) => { [['部門', '主管'], ['業務部', '王怡婷'], ['總務部', '吳建宏']].forEach((r, i) => { s.rows[i] = [...s.rows[i]!, null, ...r]; s.extras.push(...r) }) })])
add('左右兩半是同一份', 'issues', {}, [m.custom((s) => {
  const [head, ...rows] = s.rows as [Sheet['rows'][number], ...Sheet['rows']]
  s.rows = [[...head, null, ...head], ...rows.slice(0, 3).map((r, i) => [...r, null, ...rows[i + 3]!])]
})])

// ---- CSV ----
add('Big5 的 CSV', 'contacts', {}, [], 'big5')
add('CSV 上面有標題列', 'expenses', { 金額: 'comma' }, [m.meta('製表日期：2025/4/1'), m.title('零用金明細', false)], 'csv')
add('分號分隔，前面有說明', 'stock', {}, [m.title('庫存, 單位：個', false)], 'semicolon')
add('UTF-16 的 CSV', 'donors', { 生日: 'roc' }, [], 'utf16')
add('CSV 有合計與民國日期', 'equipment', { 購入日期: 'roc', 單價: 'nt' }, [m.total('合計', '數量')], 'csv')

// ---- 貼上 ----
add('貼上：標題、民國日期、合計', 'expenses', { 日期: 'roc', 金額: 'nt' }, [m.total('合計', '金額'), m.title('一月零用金')], 'paste')
add('貼上：小計列', 'equipment', {}, [m.subtotals('類別', '數量')], 'paste')
add('貼上：重複的欄位名稱', 'contacts', {}, [m.repeatHead(3)], 'paste')

// ---- 沒有欄位名稱 ----
add('沒有欄位名稱', 'expenses', {}, [m.custom((s) => { s.rows.shift(); s.top = 0; s.want.header = s.want.header.map((_, i) => `欄位 ${i + 1}`) })])
add('沒有欄位名稱，有標題', 'contacts', {}, [m.custom((s) => { s.rows.shift(); s.top = 0; s.want.header = s.want.header.map((_, i) => `欄位 ${i + 1}`); s.want.kinds[2] = 'number'; s.rows.unshift(['業務與總務名單']); s.extras.push('業務與總務名單') })])

// ---- 沒看過程式的人寫的檔案裡，第一輪讀錯的亂法 ----
const before = (...rows: Sheet['rows']): Mess => (s) => { s.rows.unshift(...rows); s.top += rows.length; s.extras.push(...rows.flat().filter((c) => c !== null).map(String)) }
const after = (row: number, ...cells: (string | number | null)[]): Mess => (s) => { s.rows.splice(s.top + row, 0, cells); s.extras.push(...cells.filter((c) => c !== null).map(String)) }
add('上面一列是「名稱：內容」', 'expenses', {}, [before(['保管人：', '黃詩涵', null, '撥補額度：', 20000])])
add('上面兩列資訊，填得比欄位名稱少', 'stock', {}, [m.twoRowHead({ 存量: ['庫存量', '安全存量'] }), before(['品項：', '零件'], ['期初庫存', 100])])
add('上面有資訊又空一列', 'issues', {}, [before(['會議日期：2026/8/20', '紀錄：', '黃詩涵'], [])])
add('CSV 前面有參數列', 'training', {}, [before(['報表名稱', '課程清單'], ['機台', 'W-03'], [])], 'csv')
add('日期與星期兩列欄位名稱', 'budget', {}, [m.custom((s) => {
  s.rows[0] = ['科目', '負責單位', 1, 2, 3, 4, 5, 6]; s.rows.splice(1, 0, [null, null, '一', '二', '三', '四', '五', '六']); s.top++
  s.merges.push('A1:A2', 'B1:B2'); s.want.header = ['科目', '負責單位', '1 一', '2 二', '3 三', '4 四', '5 五', '6 六']
})])
add('最後有平均與最高', 'budget', {}, [m.foot([null, '平均', 6750, 10800, 7800, 15550, 7175, 10500], [null, '最高', 15800, 20000, 17600, 35000, 18050, 14900])])
add('小計寫成「總務部 計」', 'contacts', {}, [m.custom((s) => s.rows.push(['總務部 計', null, 5]))])
add('每頁有頁碼與欄位名稱', 'contacts', {}, [m.repeatHead(3), after(3, null, null, '第 1 頁'), m.foot([null, null, '第 2 頁'])])
add('中間插了一句說明', 'expenses', { 日期: 'roc' }, [after(3, '以下為二月以後補登')])
add('最後一句說明，沒有空一列', 'equipment', {}, [m.foot(['★為重點設備'])])
add('間隔欄加上簽章', 'vehicles', {}, [m.spacer('里程'), m.foot(['以上車輛點交無誤'], ['簽章：'])])
add('日期帶著 00:00:00', 'expenses', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { s.rows[s.top + i]![0] = `${r[0]} 00:00:00` }) })], 'csv')
add('日期有幾格是序號數字', 'equipment', { 購入日期: ['date', 'serial', 'roc'] }, [])

// ---- 第二輪讀錯的亂法 ----
add('標題右邊寫了圖例，沒有合併', 'stock', {}, [before(['零件庫存盤點', null, null, '黃底＝需叫貨'])])
add('標題右邊寫了年份，沒有合併', 'issues', {}, [before(['問題登記簿', null, null, null, '115年'])])
add('後面幾筆還沒填', 'issues', {}, [m.put('回報人', 3, null, null), m.put('回報人', 4, null, null), m.put('回報人', 5, null, null)])
add('每頁都印標題與頁次', 'contacts', {}, [m.repeatHead(4), after(4, '公司通訊錄'), after(4, '頁次：1/2'), m.title('公司通訊錄', false)], 'csv')
add('民國三十年以前的生日', 'donors', { 生日: 'roc' }, [m.put('生日', 3, '27/2/11', '1938-02-11'), m.put('生日', 1, '19/12/2', '1930-12-02')])
add('出勤表有打勾也有請假', 'budget', {}, [m.custom((s) => {
  const marks = [['✓', '✓', '✓', '✓', '特', '✓'], ['✓', '✓', '△', '✓', '✓', '✓'], ['✓', '✓', '✓', '✓', '✓', '✓'], ['✓', '✓', '✓', '特', '✓', '✓']]
  marks.forEach((r, i) => r.forEach((v, c) => { s.rows[i + 1]![c + 2] = v; s.want.rows[i]![c + 2] = v }))
  for (let c = 1; c <= 6; c++) { s.rows[0]![c + 1] = `${c}日`; s.want.header[c + 1] = `${c}日`; s.want.kinds[c + 1] = 'text' }
})])
add('盤盈寫成 +20', 'stock', {}, [m.put('庫存量', 1, '+860', '860')])

// ---- 第三輪讀錯的亂法 ----
add('單位列沒有括號', 'equipment', {}, [m.units({ 數量: '台', 單價: '元' })])
add('合計列每一格都有數字', 'budget', {}, [m.custom((s) => {
  s.rows = s.rows.map((r) => r.toSpliced(1, 1)); s.want = { header: s.want.header.toSpliced(1, 1), kinds: s.want.kinds.toSpliced(1, 1), rows: s.want.rows.map((r) => r.toSpliced(1, 1)) }
}), m.total('總計', '1月', '2月', '3月', '4月', '5月', '6月')])
add('簽核欄只有職稱', 'contracts', {}, [m.foot([], ['承辦人', null, '組長', null, '總經理'])])
add('大寫金額與簽核', 'expenses', { 日期: 'roc' }, [m.total('總計', '金額'), m.foot(['合計新臺幣（大寫）', '貳萬柒仟元整'], ['經辦人', null, '主管', null, '會計'])])
add('小計列寫著共幾項', 'stock', {}, [m.sections('倉別', { text: (g) => `倉別：${g}` }), m.custom((s) => { s.rows.push(['小計', null, '共 2 項', 285]); s.extras.push('小計', '共 2 項', '285') })])
add('單價寫 元/月', 'contracts', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { s.rows[i + 1]![5] = `${r[5]}元/月` }); s.extras.push('元/月') })])

// ---- 第四輪讀錯的亂法 ----
add('頁碼後面有盤點人', 'stock', {}, [m.foot([null, null, null, null, '第 2 頁，共 2 頁'], ['盤點人：', '周小文', null, '複盤人：', '葉小志'])])
add('頁碼寫成 - 1 -', 'contacts', {}, [m.repeatHead(4), after(4, '公司通訊錄'), after(4, null, null, '- 1 -'), m.title('公司通訊錄')])
add('英文合計列寫著幾箱', 'stock', {}, [m.foot(['TOTAL', '21 CTNS', null, null, 17595])])
add('每組合計都填滿', 'budget', {}, [m.custom((s) => {
  s.rows = [['科目', '1月', '2月'], ['廠別：一廠'], ['電費', 100, 200], ['水費', 30, 40], ['一廠合計', 130, 240], ['廠別：二廠'], ['電費', 50, 60], ['水費', 7, 8], ['二廠合計', 57, 68]]
  s.want = { header: ['廠別', '科目', '1月', '2月'], kinds: ['text', 'text', 'number', 'number'], rows: [['一廠', '電費', '100', '200'], ['一廠', '水費', '30', '40'], ['二廠', '電費', '50', '60'], ['二廠', '水費', '7', '8']] }
  s.extras.push('一廠合計', '130', '240', '二廠合計', '57', '68')
})])
add('旁邊隔兩欄寫注意事項', 'contacts', {}, [m.custom((s) => { ['注意事項', '集合時間 08:20', '雨天照常'].forEach((v, i) => { s.rows[i]!.push(null, null, v); s.extras.push(v) }) })])
add('後面幾個月還沒有資料', 'budget', {}, [m.custom((s) => { for (const c of [6, 7]) s.want.rows.forEach((r, i) => { r[c] = null; s.rows[i + 1]![c] = null }) })])
book('第一張是兩欄的封面', [plain('封面', [['對帳資料'], ['期間', '114年5月'], ['製表', '吳小翰']]), { ...made('expenses'), name: '明細' }], 1, ['封面'])

// ---- 第五輪讀錯的亂法 ----
add('最後只寫「總務處製表」，在中間一欄', 'stock', {}, [m.foot([null, null, null, '總務處製表'])])
add('簽核欄從第一欄開始', 'stock', {}, [m.foot(['製表', null, '覆核', null, '機關首長'])])
add('評審簽名留了編號', 'budget', {}, [m.foot(['評審簽名：', null, '1.', null, '2.', null, '3.'])])
add('結尾件數與戳章', 'stock', {}, [m.foot(['合計 5 件', null, null, null, '收件戳章'])])
add('合計列第一格不是「合計」', 'budget', {}, [m.custom((s) => {
  const sums = [2, 3, 4, 5, 6, 7].map((c) => s.want.rows.reduce((a, r) => a + Number(r[c] ?? 0), 0))
  s.rows = s.rows.map((r) => r.toSpliced(1, 1)); s.want = { header: s.want.header.toSpliced(1, 1), kinds: s.want.kinds.toSpliced(1, 1), rows: s.want.rows.map((r) => r.toSpliced(1, 1)) }
  s.rows.push(['全公司', ...sums]); s.extras.push('全公司', ...sums.map(String))
})])
add('每頁都印日期與頁碼', 'contacts', {}, [m.repeatHead(4), after(4, '日期：114年3月12日', null, null, '第 2 頁'), before(['日期：114年3月12日', null, null, '第 1 頁'])])
add('欄位名稱是「一號冰箱」', 'budget', {}, [m.custom((s) => { ['一號冰箱', '二號冰箱'].forEach((n, i) => { s.rows[0]![i + 2] = n; s.want.header[i + 2] = n }) })])
add('舊系統的數量補 0、效期八碼', 'stock', {}, [m.custom((s) => {
  s.rows[0]![4] = '數量'; s.rows[0]![3] = '效期'; s.want.header[4] = '數量'; s.want.header[3] = '效期'; s.want.kinds[3] = 'date'; s.want.kinds[4] = 'number'
  s.want.rows.forEach((r, i) => { s.rows[i + 1]![4] = String(i * 37 + 12).padStart(5, '0'); r[4] = String(i * 37 + 12); s.rows[i + 1]![3] = `202704${10 + i}`; r[3] = `2027-04-${10 + i}` })
})], 'csv')
add('剩餘堂數寫「11堂」', 'stock', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { if (i % 2) { s.rows[i + 1]![4] = `${r[4]}堂` } }); s.extras.push('堂') })])

// ---- 第六輪讀錯的亂法 ----
add('合計寫在最上面', 'budget', {}, [m.custom((s) => {
  const sums = [2, 3, 4, 5, 6, 7].map((c) => s.want.rows.reduce((a, r) => a + Number(r[c] ?? 0), 0))
  s.rows.splice(1, 0, ['合計', null, ...sums]); s.extras.push('合計', ...sums.map(String))
})])
add('和上面一樣寫「〃」', 'contacts', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { if (i && r[0] && r[0] === s.want.rows[i - 1]![0]) s.rows[i + 1]![0] = '〃' }); s.extras.push('〃') })])
add('金額有萬也有億', 'budget', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { s.rows[i + 1]![2] = i % 2 ? `${i + 1}.5億` : `${i + 1},200萬`; r[2] = i % 2 ? `${i + 1}50000000` : `${i + 1}2000000` }); s.extras.push('萬', '億') })])

// ---- 第七輪讀錯的亂法 ----
const replaced = (rows: Sheet['rows'], header: string[], kinds: Sheet['want']['kinds'], want: Sheet['want']['rows'], ...extras: string[]): Mess => (s) => { s.rows = rows; s.top = 1; s.merges = []; s.want = { header, kinds, rows: want }; s.extras.push(...extras) }
add('廠商比較表，欄位名稱在最左邊', 'contacts', {}, [replaced(
  [['出遊廠商比較'], ['廠商', '甲旅行社', '乙旅行社', '丙客運'], ['聯絡人', '林小安', '陳大方', '王小美'], ['電話', '(03)5550-0777', '(03)5550-0700', '(03)5550-0307'], ['單價', 12800, 11500, 13200], ['保固', '一年', '無', '二年'], ['※以上報價含稅']],
  ['廠商', '聯絡人', '電話', '單價', '保固'], ['text', 'text', 'text', 'number', 'text'],
  [['甲旅行社', '林小安', '(03)5550-0777', '12800', '一年'], ['乙旅行社', '陳大方', '(03)5550-0700', '11500', '無'], ['丙客運', '王小美', '(03)5550-0307', '13200', '二年']], '出遊廠商比較', '※以上報價含稅')])
add('一人一張小卡片往下排', 'contacts', {}, [replaced(
  [['個案卡'], ['個案姓名', '范小棟'], ['出生日期', '26/2/10'], ['主要需求', '電話問安'], [], ['個案姓名', '朱大宇'], ['出生日期', '27/5/22'], ['主要需求', '送餐'], [], ['個案姓名', '鄭文文'], ['出生日期', '30/6/17'], ['主要需求', '陪同就醫']],
  ['個案姓名', '出生日期', '主要需求'], ['text', 'date', 'text'],
  [['范小棟', '1937-02-10', '電話問安'], ['朱大宇', '1938-05-22', '送餐'], ['鄭文文', '1941-06-17', '陪同就醫']], '個案卡')])
add('週末只寫了日期', 'expenses', {}, [m.custom((s) => { const at = s.want.rows.length; const w = s.want.header.length; for (const d of ['2026-12-26', '2026-12-27']) { s.rows.splice(s.top + at, 0, [d]); s.want.rows.splice(at, 0, [d, ...Array<null>(w - 1).fill(null)]) } })])
add('本期結餘在最後', 'stock', {}, [m.foot([null, '本期結餘', null, 25110])])
add('合併的欄位名稱底下沒有細項', 'budget', {}, [m.custom((s) => { s.rows[0]![2] = '血壓'; s.rows[0]![3] = null; s.merges.push('C1:D1'); s.want.header[2] = '血壓'; s.want.header[3] = '血壓 2' })])
add('旁邊隔一欄寫符號說明', 'budget', {}, [m.custom((s) => { s.rows[2]!.push(null, '單位都是元'); s.extras.push('單位都是元') })])
add('大類只有一欄時沒有合併', 'equipment', {}, [m.custom((s) => {
  const upper = ['基本資料', null, null, null, '保管', null, null, '其他']
  s.rows.unshift(upper); s.top++; s.merges.push('A1:D1', 'E1:G1')
  s.want.header = s.want.header.map((h, i) => `${upper[i] ?? (i < 4 ? '基本資料' : '保管')} ${h}`)
})])

// ---- 第八輪讀錯的亂法 ----
add('卡片一列放兩項', 'contacts', {}, [replaced(
  [['受訪長者資料'], [], ['姓名', '蔡小珍', '性別', '女'], ['出生日期', '35年12月6日', '居住狀況', '獨居'], [], ['姓名', '羅小萍', '性別', '女'], ['出生日期', '42年6月19日', '居住狀況', '與子女同住'], [], ['姓名', '徐小雄', '性別', '男'], ['出生日期', '25年4月23日', '居住狀況', '獨居']],
  ['姓名', '性別', '出生日期', '居住狀況'], ['text', 'text', 'date', 'text'],
  [['蔡小珍', '女', '1946-12-06', '獨居'], ['羅小萍', '女', '1953-06-19', '與子女同住'], ['徐小雄', '男', '1936-04-23', '獨居']], '受訪長者資料')])
add('小計列只寫「小計 4 項」', 'stock', {}, [m.foot([null, '小計 5 項'])])
add('帳冊每頁有過次頁與承前頁', 'stock', {}, [after(3, null, '承前頁', null, null, 500), m.repeatHead(3), after(3, null, '過次頁', null, null, 500)])
add('上方有一列摘要數字', 'expenses', {}, [before(['店數', 12, '平均得分', 87.5], [])])

// ---- 第九輪讀錯的亂法 ----
add('檢驗結果，一個人一欄', 'contacts', {}, [replaced(
  [['健檢結果'], [], ['受檢者', '林小豪', '曾小傑', '陳小宇'], ['受檢日', '2025/10/14', '2025/10/15', '2025/10/15'], ['身高(cm)', 162.5, 175, 158], ['血型', 'A', 'O', 'B'], ['尿蛋白', '(+)', '(±)', '(-)'], ['批號', 'FL25A07', 'HA2291', 'SZ0034']],
  ['受檢者', '受檢日', '身高(cm)', '血型', '尿蛋白', '批號'], ['text', 'date', 'number', 'text', 'text', 'text'],
  [['林小豪', '2025-10-14', '162.5', 'A', '(+)', 'FL25A07'], ['曾小傑', '2025-10-15', '175', 'O', '(±)', 'HA2291'], ['陳小宇', '2025-10-15', '158', 'B', '(-)', 'SZ0034']], '健檢結果')])
add('每張異常單上面都有標題', 'contacts', {}, [replaced(
  ['A-1', 'A-2', 'A-3'].flatMap((n, i) => [['異常單'], ['單號', n, '數量', `${i + 3}pcs`], ['說明', '刮傷', '結案', 'V'], []]),
  ['單號', '數量', '說明', '結案'], ['text', 'number', 'text', 'checkbox'], ['A-1', 'A-2', 'A-3'].map((n, i) => [n, String(i + 3), '刮傷', 'true']), '異常單', 'pcs')])
add('欄位名稱是 1日到 6日，內容是工時', 'budget', {}, [m.custom((s) => { for (let c = 1; c <= 6; c++) { s.rows[0]![c + 1] = `${c}日`; s.want.header[c + 1] = `${c}日` } })])
add('整欄都是沒看過的單位', 'stock', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { s.rows[i + 1]![4] = `${r[4]}件/箱` }); s.extras.push('件/箱') })])
add('最後一列是總經費', 'stock', {}, [m.foot(['總經費', null, null, null, 'NT$607,500'])])
add('午休夾在合併的時段中間', 'contacts', {}, [replaced(
  [['時段', '節次', '星期一', '星期二'], ['上午', 1, '音樂', '國文'], [null, 2, '數學', '自然'], ['午餐／午休'], ['下午', 3, '英語', '美術'], [null, 4, '體育', '國文']],
  ['時段', '節次', '星期一', '星期二'], ['text', 'number', 'text', 'text'], [['上午', '1', '音樂', '國文'], ['上午', '2', '數學', '自然'], ['下午', '3', '英語', '美術'], ['下午', '4', '體育', '國文']], '午餐／午休'), m.custom((s) => { s.merges.push('A2:A3', 'A5:A6') })])

// ---- 第十輪讀錯的亂法 ----
add('小計、營業稅、總計', 'stock', {}, [m.foot([null, null, null, '小計', 1000], [null, null, null, '營業稅 5%', 50], [null, null, null, '總計', 1050])])
add('最後一個時段還沒有人借', 'contacts', {}, [replaced(
  [['日期', '時段', '借用單位', '人數'], ['2026/6/11', '09:00-12:00', '業務部', 6], [null, '13:00-15:00', '總務部', 4], ['2026/6/12', '09:00-12:00', '人資部', 9], [null, '15:00-17:00']],
  ['日期', '時段', '借用單位', '人數'], ['date', 'text', 'text', 'number'],
  [['2026-06-11', '09:00-12:00', '業務部', '6'], ['2026-06-11', '13:00-15:00', '總務部', '4'], ['2026-06-12', '09:00-12:00', '人資部', '9'], ['2026-06-12', '15:00-17:00', null, null]]), m.custom((s) => { s.merges.push('A2:A3', 'A4:A5') })])

// ---- 第十一輪讀錯的亂法 ----
add('金額寫「1億7,255萬」', 'budget', {}, [m.custom((s) => { s.want.rows.forEach((r, i) => { s.rows[i + 1]![2] = i ? `${i}億7,255萬` : '85萬'; r[2] = i ? `${i}72550000` : '850000' }); s.extras.push('萬', '億') })])
add('欄位名稱下面寫配分', 'budget', {}, [m.units({ '1月': '(40分)', '2月': '(30分)' })])
add('供應商會重複，只寫在每張單的第一筆', 'contacts', {}, [replaced(
  [['進貨單號', '供應商', '品名', '數量'], ['P-1', '甲商行', '洗碗精', 48], [null, null, '垃圾袋', 6], ['P-2', '乙商行', '牙膏', 12], [null, null, '香皂', 24], ['P-3', '甲商行', '電池', 48], [null, null, '抹布', 9], ['累計', null, null, 147]],
  ['進貨單號', '供應商', '品名', '數量'], ['text', 'text', 'text', 'number'],
  [['P-1', '甲商行', '洗碗精', '48'], ['P-1', '甲商行', '垃圾袋', '6'], ['P-2', '乙商行', '牙膏', '12'], ['P-2', '乙商行', '香皂', '24'], ['P-3', '甲商行', '電池', '48'], ['P-3', '甲商行', '抹布', '9']], '累計', '147')])
add('只寫一次的班級，後面都是打勾的欄位', 'contacts', {}, [replaced(
  [['班級', '姓名', '籃球', '桌遊', '合唱', '烘焙'], ['501', '林小瑜', '★'], [null, '廖小誠', null, '★'], [null, '王小宇', null, null, '★'], ['601', '何小瑋', null, null, null, '★'], [null, '李小娥', '★']],
  ['班級', '姓名', '籃球', '桌遊', '合唱', '烘焙'], ['text', 'text', 'checkbox', 'checkbox', 'checkbox', 'checkbox'],
  [['501', '林小瑜', 'true', null, null, null], ['501', '廖小誠', null, 'true', null, null], ['501', '王小宇', null, null, 'true', null], ['601', '何小瑋', null, null, null, 'true'], ['601', '李小娥', 'true', null, null, null]])])

// ---- 第十二、十三輪讀錯的亂法 ----
add('比較表有一格寫不限，上面有標題', 'contacts', {}, [replaced(
  [['方案比較'], [null, '方案', '輕量', '標準', '進階'], [null, '月費', '199元', '499元', '999元'], [null, '通話', '60分鐘', '200分鐘', '500分鐘'], [null, '上網量', '3GB', '12GB', '不限'], [null, '開始日期', '115/6/1', '115/6/2', '115/6/3'], [null, '對象', '長輩', '學生', '上班族']],
  ['方案', '月費', '通話', '上網量', '開始日期', '對象'], ['text', 'number', 'number', 'text', 'date', 'text'],
  [['輕量', '199', '60', '3GB', '2026-06-01', '長輩'], ['標準', '499', '200', '12GB', '2026-06-02', '學生'], ['進階', '999', '500', '不限', '2026-06-03', '上班族']], '方案比較', '元', '分鐘')])
add('左右兩半，右半下面寫應到人數', 'contacts', {}, [replaced(
  [['座號', '姓名', '餐費', null, '座號', '姓名', '餐費'], [1, '林小惠', 80, null, 4, '蕭小明', 80], [2, '廖小豪', 60, null, 5, '劉小雯', 60], [3, '洪小妤', 80], ['總計', null, 220, null, '應到5人']],
  ['座號', '姓名', '餐費'], ['number', 'text', 'number'],
  [['1', '林小惠', '80'], ['2', '廖小豪', '60'], ['3', '洪小妤', '80'], ['4', '蕭小明', '80'], ['5', '劉小雯', '60']], '總計', '220', '應到5人')])

// ---- 加難的第十四、十五輪讀錯的亂法 ----
add('兩個部門左右並排，部門寫在上面', 'contacts', {}, [replaced(
  [['識別證領取'], [], ['部門：業務部', null, null, null, '部門：研發部'], ['工號', '姓名', '領取日', null, '工號', '姓名', '領取日'], ['0111', '蘇小雄', '-', null, '0611', '張小玲', '115/9/1'], ['0115', '蔡小翰', '115/9/2', null, '0615', '呂小宏', '-'], ['0119', '江小傑', '115/9/3'], [], ['合計 5 人，請於月底前領完']],
  ['部門', '工號', '姓名', '領取日'], ['text', 'text', 'text', 'date'],
  [['業務部', '0111', '蘇小雄', null], ['業務部', '0115', '蔡小翰', '2026-09-02'], ['業務部', '0119', '江小傑', '2026-09-03'], ['研發部', '0611', '張小玲', '2026-09-01'], ['研發部', '0615', '呂小宏', null]], '識別證領取', '合計 5 人，請於月底前領完')])
add('左右兩半各有自己的分類列', 'contacts', {}, [replaced(
  [['外帶價目表'], [], ['品名', '小份', '大份', null, '品名', '小份', '大份'], ['飯類', null, null, null, '湯品'], ['滷肉飯', '25元', '45元', null, '貢丸湯', '45元', '65元'], ['雞絲飯', '25元', '45元', null, '蛤蜊湯', '35元', '55元'], ['麵類', null, null, null, '小菜'], ['麻醬麵', '20元', '40元', null, '皮蛋', '40元', '50元']],
  ['分組', '品名', '小份', '大份'], ['text', 'text', 'number', 'number'],
  [['飯類', '滷肉飯', '25', '45'], ['飯類', '雞絲飯', '25', '45'], ['麵類', '麻醬麵', '20', '40'], ['湯品', '貢丸湯', '45', '65'], ['湯品', '蛤蜊湯', '35', '55'], ['小菜', '皮蛋', '40', '50']], '外帶價目表', '元')])
add('廠區底下還有產線', 'stock', {}, [replaced(
  [['工單', '料號', '產量'], ['廠區：北廠'], ['產線：A線'], ['W1', 'P880-A', 1389], ['W2', 'P958-A', 2231], [null, '小計', 3620], ['產線：B線'], ['W3', 'P144-A', 1686], ['廠區：南廠'], ['產線：C線'], ['W4', 'P988-B', 1856], ['W5', 'P778-A', 1486]],
  ['廠區', '產線', '工單', '料號', '產量'], ['text', 'text', 'text', 'text', 'number'],
  [['北廠', 'A線', 'W1', 'P880-A', '1389'], ['北廠', 'A線', 'W2', 'P958-A', '2231'], ['北廠', 'B線', 'W3', 'P144-A', '1686'], ['南廠', 'C線', 'W4', 'P988-B', '1856'], ['南廠', 'C線', 'W5', 'P778-A', '1486']], '小計', '3620')])
add('左邊直書的標題合併整張表', 'stock', {}, [m.custom((s) => {
  s.rows.forEach((r, i) => r.unshift(i ? null : '零件盤點表'))
  s.merges = s.merges.concat(`A1:A${s.rows.length}`); s.extras.push('零件盤點表')
})])
add('兩張卡片並排往下疊，中間畫線', 'contacts', {}, [replaced(
  [['財產卡'], [], ...[['IT-7', 'IT-8'], ['IT-9', 'IT-10'], ['IT-11', null]].flatMap(([a, b], i) => [
    ['財產編號：', a!, null, ...b ? ['財產編號：', b] : []], ['品名：', '筆電', null, ...b ? ['品名：', '投影機'] : []], ['購置日期：', `111年3月${i + 5}日`, null, ...b ? ['購置日期：', '111年6月10日'] : []], ['- - - - - - - -']])],
  ['財產編號', '品名', '購置日期'], ['text', 'text', 'date'],
  [['IT-7', '筆電', '2022-03-05'], ['IT-8', '投影機', '2022-06-10'], ['IT-9', '筆電', '2022-03-06'], ['IT-10', '投影機', '2022-06-10'], ['IT-11', '筆電', '2022-03-07']], '財產卡')])
add('一格寫「名稱：內容」，一直往下', 'contacts', {}, [replaced(
  [['失物招領登記'], [], ...['雨傘', '水壺', '外套', '鑰匙'].flatMap((v, i) => [[`物品：${v}`], [`拾獲日期：115/9/${i + 1}`], [`拾獲地點：${i + 1}樓`], []])],
  ['物品', '拾獲日期', '拾獲地點'], ['text', 'date', 'text'], ['雨傘', '水壺', '外套', '鑰匙'].map((v, i) => [v, `2026-09-0${i + 1}`, `${i + 1}樓`]), '失物招領登記')])
add('名稱在上、內容在下，兩排才是一筆', 'contacts', {}, [replaced(
  [['在建工程'], [], ...['體育館', '道路', '公園'].flatMap((v, i) => [['工程編號', '工程名稱'], [`ENG-${i + 1}`, v], ['開工日期', '進度'], [`115/3/${i + 1}`, '15%'], []])],
  ['工程編號', '工程名稱', '開工日期', '進度'], ['text', 'text', 'date', 'number'], ['體育館', '道路', '公園'].map((v, i) => [`ENG-${i + 1}`, v, `2026-03-0${i + 1}`, '0.15']), '在建工程')])
add('整張表貼在同一欄', 'contacts', {}, [replaced(
  [['以下為報名資料，請協助匯入。'], ['報名序號,姓名,單位'], ['1,林小安,甲單位'], ['2,陳大方,乙單位'], ['3,王小美,丙單位'], ['4,李小明,丁單位']],
  ['報名序號', '姓名', '單位'], ['number', 'text', 'text'], [['1', '林小安', '甲單位'], ['2', '陳大方', '乙單位'], ['3', '王小美', '丙單位'], ['4', '李小明', '丁單位']], '以下為報名資料，請協助匯入。')])
add('欄位名稱在左邊有兩層，又折成上下兩塊', 'contacts', {}, [replaced(
  [['年度', null, '110年', '111年', '112年'], ['會員', '人數', 180, 193, 206], [null, '新增', 12, 9, 4], ['理事長', null, '游小雄', '游小雄', '簡小娥'], ['大會日期', null, '110/3/8', '111/3/9', '112/3/10']],
  ['年度', '會員 人數', '會員 新增', '理事長', '大會日期'], ['text', 'number', 'number', 'text', 'date'],
  [['110年', '180', '12', '游小雄', '2021-03-08'], ['111年', '193', '9', '游小雄', '2022-03-09'], ['112年', '206', '4', '簡小娥', '2023-03-10']]), m.custom((s) => { s.merges.push('A1:B1', 'A2:A3', 'A4:B4', 'A5:B5') })])
add('檢驗紀錄折成上下兩塊', 'contacts', {}, [replaced(
  [['量測日', '2025/7/1', '2025/7/2', '2025/7/3'], ['收縮壓', 128, 122, 118], ['體重', '68.0kg', '68.3kg', '68.1kg'], ['量測人', '林小安', '陳大方', '林小安'], ['症狀'], [], ['量測日', '2025/7/4', '2025/7/5', '2025/7/6'], ['收縮壓', 115, 123, 154], ['體重', '68.7kg', '68.2kg', '69.1kg'], ['量測人', '林小安', '陳大方', '陳大方'], ['症狀', null, '頭暈']],
  ['量測日', '收縮壓', '體重', '量測人', '症狀'], ['date', 'number', 'number', 'text', 'text'],
  [1, 2, 3, 4, 5, 6].map((d, i) => [`2025-07-0${d}`, ['128', '122', '118', '115', '123', '154'][i]!, ['68.0', '68.3', '68.1', '68.7', '68.2', '69.1'][i]!, ['林小安', '陳大方', '林小安', '林小安', '陳大方', '陳大方'][i]!, d === 5 ? '頭暈' : null]), 'kg')])
add('第一筆是填寫範例', 'expenses', {}, [m.custom((s) => { s.rows.splice(s.top, 0, ['範例', '王大明', '文具', 100]); s.extras.push('範例', '王大明') })])
add('同一張單的後幾項，前兩欄空著', 'contacts', {}, [replaced(
  [['訂單編號', '下單日', '商品', '數量'], ['A-100', '2025/11/11', '手工皂', 1], ['A-103', '2025/11/12', '香氛蠟燭', 2], [null, null, '托特包', 3], ['A-106', '2025/11/13', '擴香石', 1], ['A-109', '2025/11/14', '明信片', 5], ['A-112', '2025/11/15', '書籤', 2]],
  ['訂單編號', '下單日', '商品', '數量'], ['text', 'date', 'text', 'number'],
  [['A-100', '2025-11-11', '手工皂', '1'], ['A-103', '2025-11-12', '香氛蠟燭', '2'], ['A-103', '2025-11-12', '托特包', '3'], ['A-106', '2025-11-13', '擴香石', '1'], ['A-109', '2025-11-14', '明信片', '5'], ['A-112', '2025-11-15', '書籤', '2']])])

// ---- 第十六、十七輪加難題量出來的 ----
add('一筆寫成上下兩列，病歷號合併', 'contacts', {}, [replaced(
  [['病歷號', '姓名', '生日', '上次回診'], [null, '手機', '診斷', '下次預約'], ...['林小安', '陳大方', '王小美', '李小明'].flatMap((v, i) => [[`00${i + 1}`, v, `80/4/${i + 1}`, `115/4/${i + 7}`], [null, `0900-000-00${i}`, '高血壓', `115/6/${i + 2}`]])],
  ['病歷號', '姓名', '生日', '上次回診', '手機', '診斷', '下次預約'], ['text', 'text', 'date', 'date', 'text', 'text', 'date'],
  ['林小安', '陳大方', '王小美', '李小明'].map((v, i) => [`00${i + 1}`, v, `1991-04-0${i + 1}`, `2026-04-${String(i + 7).padStart(2, '0')}`, `0900-000-00${i}`, '高血壓', `2026-06-0${i + 2}`]))])
add('一筆三列，每一筆之間空一列', 'contacts', {}, [replaced(
  [['收件登記'], [], ['單號', '客人', '電話'], [null, '衣物', '件數'], [null, '金額', '取件日'], ...['襯衫', '西裝', '窗簾', '大衣'].flatMap((v, i) => [[`T-${i + 1}`, '林小安', `0900-000-10${i}`], [null, v, `${i + 1}件`], [null, `${i + 1}40元`, `115/5/${i + 3}`], []])],
  ['單號', '客人', '電話', '衣物', '件數', '金額', '取件日'], ['text', 'text', 'text', 'text', 'number', 'number', 'date'],
  ['襯衫', '西裝', '窗簾', '大衣'].map((v, i) => [`T-${i + 1}`, '林小安', `0900-000-10${i}`, v, String(i + 1), `${i + 1}40`, `2026-05-0${i + 3}`]), '收件登記', '元')])
add('卡片兩張並排，每張裡面又有兩組', 'contacts', {}, [replaced(
  [['學員資料卡'], [], ...[0, 2].flatMap((n) => [
    ['學生：', `學生${n + 1}`, '年級：', '國一', null, '學生：', `學生${n + 2}`, '年級：', '國二'],
    ['開課日：', `115/7/${n + 1}`, '學費：', '9,000元', null, '開課日：', `115/7/${n + 2}`, '學費：', '8,500元'], []])],
  ['學生', '年級', '開課日', '學費'], ['text', 'text', 'date', 'number'], [1, 2, 3, 4].map((n) => [`學生${n}`, n % 2 ? '國一' : '國二', `2026-07-0${n}`, n % 2 ? '9000' : '8500']), '學員資料卡', '元')])
add('每張訂單的單號、客戶、日期寫在同一列', 'contacts', {}, [replaced(
  [['出貨明細'], [], ...[1, 2, 3].flatMap((n) => [[`訂單編號：B${n}`, `客戶：客戶${n}`, null, `下單日：115/5/${n}`], ['貨號', '品名', '數量', '金額'], ['01', '杯墊', n, n * 100], ['02', '陶杯', 2, 600], [null, null, '小計', n * 100 + 600], []])],
  ['訂單編號', '客戶', '下單日', '貨號', '品名', '數量', '金額'], ['text', 'text', 'date', 'text', 'text', 'number', 'number'],
  [1, 2, 3].flatMap((n) => [[`B${n}`, `客戶${n}`, `2026-05-0${n}`, '01', '杯墊', String(n), String(n * 100)], [`B${n}`, `客戶${n}`, `2026-05-0${n}`, '02', '陶杯', '2', '600']]), '出貨明細', '小計')])
add('四張小表排成兩排兩欄', 'contacts', {}, [replaced(
  [['水表抄錄'], [], ...[2, 4].flatMap((f) => [[`樓層：${f}樓`, null, null, null, `樓層：${f + 1}樓`], ['戶別', '上期', '本期', null, '戶別', '上期', '本期'], ...[1, 2].map((n) => [`${f}0${n}室`, 100 * f + n, 120 * f + n, null, `${f + 1}0${n}室`, 100 * f + n + 7, 120 * f + n + 7]), []])],
  ['樓層', '戶別', '上期', '本期'], ['text', 'text', 'number', 'number'],
  [2, 4].flatMap((f) => [0, 1].flatMap((s) => [1, 2].map((n) => [`${f + s}樓`, `${f + s}0${n}室`, String(100 * f + n + s * 7), String(120 * f + n + s * 7)]))), '水表抄錄'),
  m.custom((s) => { s.merges.push('A3:C3', 'E3:G3', 'A8:C8', 'E8:G8') })])
add('數量級距橫排當欄位名稱', 'contacts', {}, [replaced(
  [['紙材', '500張', '1000張', '3000張', '工作天'], ['一級卡', 550, 770, 1650, '3天'], ['象牙卡', 480, 790, 1440, '5天'], ['棉絮紙', 410, 690, 1230, '7天']],
  ['紙材', '500張', '1000張', '3000張', '工作天'], ['text', 'number', 'number', 'number', 'number'],
  [['一級卡', '550', '770', '1650', '3'], ['象牙卡', '480', '790', '1440', '5'], ['棉絮紙', '410', '690', '1230', '7']], '天')])

// ---- 第十八、十九輪加難題量出來的 ----
add('全部是文字的分組表，欄位名稱在左邊', 'contacts', {}, [replaced(
  [['專題分組表'], [], ['組別', '第一組', '第二組', '第三組', '第四組'], ['題目', '智慧澆花', '二手書平台', '校園導覽', '記帳程式'], ['組長', '李小明', '陳大方', '王小美', '林小安'], ['組員1', '何一', '曾二', '江三', '黃四'], ['組員2', '廖五', '謝六', null, '鄭七']],
  ['組別', '題目', '組長', '組員1', '組員2'], ['text', 'text', 'text', 'text', 'text'],
  [['第一組', '智慧澆花', '李小明', '何一', '廖五'], ['第二組', '二手書平台', '陳大方', '曾二', '謝六'], ['第三組', '校園導覽', '王小美', '江三', null], ['第四組', '記帳程式', '林小安', '黃四', '鄭七']], '專題分組表')])
add('每班最後寫異常人數，座號重新起算', 'contacts', {}, [replaced(
  [['班級：甲班'], ['座號', '姓名', '左眼', '右眼', '複檢'], [1, '林小安', '1.1', '1.0', null], [2, '陳大方', '0.8', '0.4', 'V'], [3, '王小美', '0.9', '1.1', null], ['異常人數', 1], [], ['班級：乙班'], ['座號', '姓名', '左眼', '右眼', '複檢'], [1, '李小明', '0.3', '0.5', 'V'], [2, '何一', '1.2', '1.0', null], ['異常人數', 1]],
  ['班級', '座號', '姓名', '左眼', '右眼', '複檢'], ['text', 'number', 'text', 'number', 'number', 'checkbox'],
  [['甲班', '1', '林小安', '1.1', '1.0', null], ['甲班', '2', '陳大方', '0.8', '0.4', 'true'], ['甲班', '3', '王小美', '0.9', '1.1', null], ['乙班', '1', '李小明', '0.3', '0.5', 'true'], ['乙班', '2', '何一', '1.2', '1.0', null]], '異常人數')])
add('左邊寫備註，右邊寫小計、稅額、總計', 'contacts', {}, [replaced(
  [['報價單'], [], ['項次', '品名', '數量', '單位', '單價', '金額'], [1, '會議桌', 2, '張', 6800, 13600], [2, '椅子', 12, '張', 3250, 39000], [3, '活動櫃', 12, '個', 1980, 23760], [], ['備註：', null, null, null, '小計', 76360], ['1. 交貨期約 14 天', null, null, null, '營業稅 5%', 3818], ['2. 訂金三成', null, null, null, '總計', 80178]],
  ['項次', '品名', '數量', '單位', '單價', '金額'], ['number', 'text', 'number', 'text', 'number', 'number'],
  [['1', '會議桌', '2', '張', '6800', '13600'], ['2', '椅子', '12', '張', '3250', '39000'], ['3', '活動櫃', '12', '個', '1980', '23760']], '報價單', '1. 交貨期約 14 天', '2. 訂金三成', '營業稅 5%', '3818')])
add('部門自己一列，寫在部門那一欄', 'contacts', {}, [replaced(
  [['部門', '工號', '到職日', '職稱'], ['研發部'], [null, '01021', '108.03.03', '課長'], [null, '01058', '113.02.05', '工程師'], ['業務部'], [null, '02003', '110.06.01', '專員'], [null, '02011', '111.07.15', '經理']],
  ['部門', '工號', '到職日', '職稱'], ['text', 'text', 'date', 'text'],
  [['研發部', '01021', '2019-03-03', '課長'], ['研發部', '01058', '2024-02-05', '工程師'], ['業務部', '02003', '2021-06-01', '專員'], ['業務部', '02011', '2022-07-15', '經理']])])
add('左右兩半又分兩頁，中間印頁碼', 'contacts', {}, [replaced(
  [0, 1].flatMap((p) => [['報到單'], ['准考證', '姓名', '級別', null, '准考證', '姓名', '級別'], ...[1, 2, 3].map((n) => [`${'AC'[p]}0${n}`, '林小安', '國小', null, `${'BD'[p]}0${n}`, '陳大方', '國中']), [null, null, null, `- ${p + 1} -`], []]),
  ['准考證', '姓名', '級別'], ['text', 'text', 'text'], [0, 1].flatMap((p) => [0, 1].flatMap((s) => [1, 2, 3].map((n) => [`${['AB', 'CD'][p]![s]}0${n}`, s ? '陳大方' : '林小安', s ? '國中' : '國小']))), '報到單')])
add('最後幾筆只寫了名稱，也是資料', 'contacts', {}, [replaced(
  [['名稱', '編號', '位置', '數量'], ['書櫃', 'A-1', '一樓', 2], ['投影機', 'A-2', '二樓', 1], ['水壺'], ['冷氣', 'A-3', '三樓', 4], ['電扇', 'A-4', '一樓', 3], ['雨傘架']],
  ['名稱', '編號', '位置', '數量'], ['text', 'text', 'text', 'number'], [['書櫃', 'A-1', '一樓', '2'], ['投影機', 'A-2', '二樓', '1'], ['水壺', null, null, null], ['冷氣', 'A-3', '三樓', '4'], ['電扇', 'A-4', '一樓', '3'], ['雨傘架', null, null, null]])])
