import type { Task } from './tasks.ts'
import { count, day, find, first, handedIn, people, says, tsv, unless, views } from './scenarios.ts'

// 比較難的完整情境：接手已經有資料的表、每個月更新、處理同事的回報、把改錯的救回來。資料都是編的。

const zone = { check: false, timeZone: 'Asia/Taipei' }
// 試用時瀏覽器的今天，和 world.ts 相同。
const now = '2026-12-28'
const iso = (d: string) => d.replaceAll('/', '-')

// ---- 1. 每月更新名冊 ----
const depts = ['業務部', '品保部', '總務部', '資訊部']
const family = [...'陳林黃張李王吳劉蔡楊'], given = ['志明', '淑芬', '家豪', '雅婷']
const staff = Array.from({ length: 40 }, (_, i) => [`A${String(101 + i)}`, `${family[i % 10]}${given[Math.floor(i / 10)]}`, depts[(i * 3 + Math.floor(i / 6)) % 4]!, String(2100 + i * 3), `20${10 + (i % 15)}/0${1 + (i % 9)}/15`])
const left = [staff[8]![1]!, staff[27]![1]!]
const moved = [3, 14, 22, 35]
const newcomers = [['A141', '郭子晴', '業務部', '2301', '2026/12/14'], ['A142', '許書豪', '資訊部', '2304', '2026/12/21'], ['A143', '鄭宜庭', '業務部', '2307', '2026/12/28']]
// 人事給的新名單：有人換部門、有兩格沒填分機、離職的已經拿掉。
const latest = [...staff.map((s, i) => [s[0]!, s[1]!, moved.includes(i) ? depts[(depts.indexOf(s[2]!) + 1) % 4]! : s[2]!, [5, 19].includes(i) ? '' : s[3]!, s[4]!]).filter((s) => !left.includes(s[1]!)), ...newcomers]
const sales = latest.filter((s) => s[2] === '業務部').length

// ---- 2. 廠商與採購 ----
const vendors = ['永昌五金', '大同紙業', '佳美清潔', '快印影像', '宏遠電料', '綠意盆栽', '安心保全', '晨光餐盒'].map((n, i) => [n, `${family[i]}${['先生', '小姐'][i % 2]}`, `02-2${String(5100000 + i * 13579)}`])
const buys = Array.from({ length: 34 }, (_, i) => [day(1 + (i * 5) % 12, 1 + (i * 7) % 27), vendors[(i * 3 + Math.floor(i / 8)) % 8]![0]!, ['耗材', '維修', '備品'][i % 3]!, String(800 + (i * 1730) % 9200)])
const paid = buys.filter((b) => b[1] === '宏遠電料').reduce((s, b) => s + Number(b[3]), 0)

// ---- 3. 同事回報 ----
const book = people.concat('周怡婷', '郭子晴', '許書豪', '鄭宜庭').map((n, i) => [n, `demo${i + 1}@example.com`, String(3100 + i * 7), `${3 + (i % 3)} 樓 ${'ABC'[i % 3]}${1 + i}`])

// ---- 4. 改錯的價目表 ----
const goods = Array.from({ length: 32 }, (_, i) => [`${['螺絲', '墊片', '膠帶', '手套'][i % 4]} ${String(i + 1).padStart(2, '0')}`, ['五金', '五金', '耗材', '耗材'][i % 4]!, String(15 + (i * 37) % 260), ['永昌五金', '佳美清潔'][Math.floor(i / 4) % 2]!])
const zeroed = [6, 13, 21, 28]
const removed = goods[17]!

// ---- 5. 維修月報 ----
const fixes = Array.from({ length: 60 }, (_, i) => { const m = 1 + (i * 5) % 12; return [`${['冷氣', '影印機', '門禁', '飲水機', '燈具'][i % 5]}維修 ${String(i + 1).padStart(2, '0')}`, ['三樓', '一樓', '倉庫'][i % 3]!, m >= 11 && i % 2 ? '處理中' : '完成', String(900 + (i * 1370) % 6800), iso(day(m, 1 + (i * 11) % 27))] })
const spent = (m: string) => fixes.filter((f) => f[4]!.startsWith(m)).reduce((s, f) => s + Number(f[3]), 0)
const open = fixes.filter((f) => f[2] === '處理中').length

// ---- 6. 手機巡檢 ----
const spots = Array.from({ length: 30 }, (_, i) => [`滅火器 ${String(i + 1).padStart(2, '0')}`, `${1 + (i % 5)} 樓${['東側', '西側', '電梯旁'][i % 3]}`, i % 4 === 1 ? '還沒檢查' : '正常', i % 4 === 1 ? '' : iso(day(12, 1 + i % 20))])
const unseen = spots.filter((s) => s[2] === '還沒檢查')

// ---- 7. 校驗與續約 ----
const gear = Array.from({ length: 26 }, (_, i) => [`${['卡尺', '壓力表', '電子秤', '溫度計'][i % 4]}-${String(i + 1).padStart(2, '0')}`, ['王志明', '林雅婷', '陳冠宇'][i % 3]!, ['每年', '每半年'][i % 2]!, ...(i < 6 ? [i % 2 ? `2026-07-0${1 + i}` : `2026-01-0${2 + i}`, i % 2 ? `2027-01-0${1 + i}` : `2027-01-0${2 + i}`] : [i % 2 ? `2026-10-${10 + (i % 15)}` : `2026-06-${10 + (i % 15)}`, i % 2 ? `2027-04-${10 + (i % 15)}` : `2027-06-${10 + (i % 15)}`])])
const deals = [['影印機租賃', '快印影像', '2027-01-10'], ['清潔服務', '佳美清潔', '2027-08-31'], ['冷氣保養', '清涼空調', '2027-05-20'], ['保全服務', '安心保全', '2027-10-15'], ['飲水機租賃', '好水生活', '2027-03-31']]

// ---- 8. 常來查的人 ----
const shops = Array.from({ length: 48 }, (_, i) => [`${['永昌', '大同', '佳美', '宏遠', '晨光', '安心'][i % 6]}${['工程', '企業', '商行', '實業'][Math.floor(i / 6) % 4]}${i >= 24 ? '二廠' : ''}`, ['北區', '中區', '南區'][(i * 2 + Math.floor(i / 5)) % 3]!, ['維修', '耗材', '清潔', '運輸'][(i + Math.floor(i / 7)) % 4]!, `${family[(i * 3) % 10]}${['先生', '小姐'][i % 2]}`, `0${2 + i % 3}-2${String(3100000 + i * 23457)}`])
const matched = shops.filter((s) => s[1] === '北區' && s[2] === '維修').length

// ---- 9. 接手前人的清單 ----
const kinds = { 筆電: ['筆電', '筆記型電腦', 'NB'], 桌機: ['桌機', '桌上型電腦'], 螢幕: ['螢幕', '顯示器'] }
const kindOf = (i: number) => (['筆電', '螢幕', '筆電', '桌機'] as const)[i % 4]!
const single = Array.from({ length: 44 }, (_, i) => [`PC-${String(101 + i)}`, kinds[kindOf(i)][Math.floor(i / 4) % kinds[kindOf(i)].length]!, ['王志明', '林雅婷', '陳冠宇', '黃怡君', '張家豪'][(i * 2 + Math.floor(i / 5)) % 5]!, `${2 + (i % 4)} 樓`, day(1 + (i * 5) % 12, 1 + (i * 7) % 27, 2022 + (i % 4))])
const again = [7, 18, 33]
const assets = [...single, ...again.map((i) => [single[i]![0]!, single[i]![1]!, '', '', single[i]![4]!])]
const laptops = single.filter((_, i) => kindOf(i) === '筆電').length

// ---- 10. 耗材庫存 ----
const items = ['A4 影印紙', '原子筆', '碳粉匣', '電池', '便利貼', '資料夾', '衛生紙', '口罩'].map((n, i) => [n, ['箱', '盒', '支', '包'][i % 4]!, String([10, 12, 4, 20, 15, 30, 24, 8][i])])
const start0 = [31, 25, 17, 22, 21, 80, 60, 16]
const moves = [...items.map((x, i) => [day(1, 2), x[0]!, String(start0[i]), '']), ...Array.from({ length: 40 }, (_, i) => [day(1 + Math.floor(i / 4), 3 + (i * 7) % 24), items[(i * 3) % 8]![0]!, String(i % 9 === 8 ? 10 : -(1 + (i * 5) % 4)), people[i % 6]!])]
const leftOf = (n: string) => moves.filter((m) => m[1] === n).reduce((a, m) => a + Number(m[2]), 0) - (n === '電池' ? 6 : 0)
const short = items.filter((x) => leftOf(x[0]!) < Number(x[2])).map((x) => x[0]!)

// ---- 11. 明年的報價 ----
const quotes = Array.from({ length: 276 }, (_, i) => [`${['螺絲', '墊片', '接頭', '軟管', '束帶', '濾網'][i % 6]}-${String(1001 + i)}`, ['永昌五金', '佳美清潔'][i % 2]!, i % 46 === 8 ? '' : String(18 + (i * 37) % 460), i % 3 ? '2026-12-31' : '2027-01-31'])
const dearer = (p: string) => (p ? String(Math.floor((Number(p) * 105 + 50) / 100)) : '')
const asked = quotes[172]!

// ---- 12. 明年的例行工作 ----
const chores = Array.from({ length: 36 }, (_, i) => { const m = 1 + i % 12; return [`2026 ${['消防申報', '電梯年檢', '水塔清洗', '保險續保', '冷氣保養', '資安教育'][i % 6]} ${String(i + 1).padStart(2, '0')}`, ['王志明', '林雅婷', '黃怡君'][(i + Math.floor(i / 12)) % 3]!, day(m, 3 + (i * 5) % 24), m > 11 ? '' : day(m, 4 + (i * 5) % 24), m > 11 ? '未完成' : '已完成', String(2000 + (i * 700) % 9000)] })
const spring = chores.filter((c) => c[2]! < '2026/04' || c[2]! < '2026-04').length

// ---- 13. 同一家廠商登記了兩次 ----
const firms = [['大同紙業', '', '02-25113579', '新北市樹林區中正路 12 號', '月結 30 天'], ...['永昌五金', '佳美清潔', '快印影像', '宏遠電料', '綠意盆栽', '安心保全', '晨光餐盒'].map((n, i) => [n, `${family[i]}${['先生', '小姐'][i % 2]}`, `02-2${String(6100000 + i * 13579)}`, `台北市${['中山', '大安', '信義'][i % 3]}區 ${i + 3} 號`, '']), ['大同紙業有限公司', '周小姐', '02-86001234', '', '發票抬頭要寫全名']]
const orders = Array.from({ length: 30 }, (_, i) => [day(1 + (i * 5) % 12, 1 + (i * 7) % 27), firms[i % 3 === 0 ? (i % 2 ? 0 : 8) : 1 + i % 7]![0]!, ['影印紙', '清潔劑', '名片', '燈管'][i % 4]!, String(600 + (i * 1730) % 8200)])
const paper = orders.filter((o) => o[1]!.startsWith('大同紙業'))

// 收文登記：號碼一路編下來，上週忙，有五件只寫了內容沒編號。
const letters = Array.from({ length: 58 }, (_, i) => [i < 53 ? `收-2026-${String(131 + i)}` : '', day(9 + Math.floor(i / 16), 1 + (i % 16) + (i % 16 > 7 ? 8 : 0)), ['市政府', '工業局', '環保局', '同業公會', '區公所'][i % 5]!, `${['檢查通知', '說明會', '調查表', '補助辦法'][i % 4]} ${String(i + 1).padStart(2, '0')}`, ['王志明', '林雅婷', '陳冠宇'][i % 3]!])

// 年底整理：有幾家廠商整年都沒有採購過。
const sellers = Array.from({ length: 34 }, (_, i) => [`${['永昌', '大同', '佳美', '宏遠', '晨光', '安心', '綠意', '快印'][i % 8]}${['五金', '紙業', '工程', '企業', '商行'][Math.floor(i / 8)]}`, `02-2${String(5100000 + i * 3571)}`, ['維修', '耗材', '服務'][i % 3]!, '往來中'])
const quiet = [4, 11, 17, 23, 30]
const bought = Array.from({ length: 96 }, (_, i) => { const active = sellers.filter((_, k) => !quiet.includes(k)); return [day(1 + (i * 5) % 12, 1 + (i * 7) % 27), active[(i * 7 + Math.floor(i / 29)) % active.length]![0]!, String(900 + (i * 2370) % 18000)] })
const spentOn = (n: string) => bought.filter((b) => b[1] === n).reduce((a, b) => a + Number(b[2]), 0)
const biggest = sellers.map((s) => s[0]!).sort((a, b) => spentOn(b) - spentOn(a))[0]!

/** 每樓 9 支滅火器；1 樓這個月已經看過 6 支，3 樓上個月有兩支還是別的狀態。 */
const bottles = [1, 2, 3, 4].flatMap((floor) => ['樓梯口', '茶水間', '會議室', '影印室', '電梯旁', '機房', '走廊東側', '走廊西側', '逃生門'].map((place, i) =>
  [`${floor}F-0${i + 1}`, `${floor} 樓`, place, floor === 3 && i === 1 ? '待確認' : floor === 2 && i === 6 ? '要更換' : '正常', floor === 1 && i < 6 ? '2026/12/07' : `2026/11/${10 + floor}`, '']))
const third = bottles.filter((b) => b[1] === '3 樓')
const unchecked = bottles.filter((b) => b[1] !== '3 樓' && b[4]!.startsWith('2026/11')).length

/** 要交接的人負責的東西分在三張表；備註裡提到的名字是以前的紀錄，不能改。 */
const keepers = ['林雅婷', '王志明', '陳冠宇', '張淑芬', '李建宏']
const keep = (i: number) => keepers[(i * 7 + Math.floor(i / 5)) % 5]!
const owned = {
  設備保管: { fields: ['設備編號', '名稱', '保管人', '備註'], kinds: ['text', 'text', 'select', 'text'], rows: Array.from({ length: 46 }, (_, i) => [`EQ-${101 + i}`, ['筆電', '投影機', '螢幕', '相機'][i % 4]!, keep(i), i === 9 ? '2024 年由林雅婷驗收' : '']) },
  合約追蹤: { fields: ['合約名稱', '承辦人', '到期日'], kinds: ['text', 'select', 'date'], rows: Array.from({ length: 23 }, (_, i) => [`${['影印機租賃', '清潔服務', '網路專線', '保全服務', '軟體授權'][i % 5]}合約 ${i + 1}`, keep(i + 3), `2027/${1 + (i % 12)}/15`]) },
  公文追蹤: { fields: ['文號', '主旨', '承辦人', '狀態'], kinds: ['text', 'text', 'select', 'select'], rows: Array.from({ length: 38 }, (_, i) => [`文-${301 + i}`, ['消防檢查', '環保申報', '場地借用', '教育訓練'][i % 4]!, keep(i + 1), i % 3 ? '已結案' : '辦理中']) },
  訪客登記: { fields: ['日期', '訪客', '事由'], kinds: ['date', 'text', 'text'], rows: Array.from({ length: 12 }, (_, i) => [`2026/12/${1 + i}`, `訪客 ${i + 1}`, i % 2 ? '開會' : '送貨']) },
}
const leaver = '林雅婷', heir = '陳冠宇'
const handed = [...owned.設備保管.rows.filter((r) => r[2] === leaver), ...owned.合約追蹤.rows.filter((r) => r[1] === leaver), ...owned.公文追蹤.rows.filter((r) => r[2] === leaver && r[3] === '辦理中')].length

/** 年底盤點：掃描器掃到的編號有的重複、有的是小寫，還有兩個清冊上沒有。 */
const register = Array.from({ length: 64 }, (_, i) => [`FA-${1001 + i}`, ['筆記型電腦', '辦公椅', '投影機', '碎紙機'][i % 4]!, ['總務', '業務', '研發', '品保'][Math.floor(i / 3) % 4]!, `${1 + (i % 5)} 樓`])
const lost = [6, 19, 20, 38, 57]
const strays = ['FA-0977', 'FA-2003']
const scanned = [...register.filter((_, i) => !lost.includes(i)).map((a, i) => (i % 11 === 3 ? a[0]!.toLowerCase() : a[0]!)), register[2]![0]!, register[30]![0]!, ...strays].map((_, i, all) => all[(i * 23) % all.length]!)

/** 收回條：大家用手寫或在群組回覆，名字有打錯的、多寫幾個字的，還有兩位同名。 */
const crew = Array.from({ length: 48 }, (_, i) => [`B${2001 + i}`, i === 9 || i === 30 ? '陳怡君' : `${'林王張李吳劉蔡楊'[i % 8]}${'雅家怡志美建淑俊'[Math.floor(i / 8) % 8]}${'婷豪文明玲宏芬傑慧'[(i * 5) % 9]}`, ['總務部', '業務部', '研發部', '品保部'][i % 4]!, i % 7 === 2 ? '未繳' : '已繳'])
const absentees = [4, 11, 17, 26, 30, 35, 44]
const typo = crew[20]![1]!, slip = crew[33]![1]!
const replies = [...crew.flatMap((c, i) => (absentees.includes(i) ? [] : i === 20 ? [`${typo.slice(0, 2)}庭`] : i === 33 ? [`${slip}（已交紙本）`] : [c[1]!])), crew[2]![1]!, '廠商趙先生'].map((_, i, all) => all[(i * 17) % all.length]!)

/** 輪值表：五個人輪流，每週一位，接著往下排。 */
const turn = ['林雅婷', '陳冠宇', '王志明', '黃怡君', '張家豪']
const week = (i: number) => new Date(Date.UTC(2026, 6, 6 + i * 7)).toISOString().slice(0, 10)
const roster = Array.from({ length: 25 }, (_, i) => [week(i).replaceAll('-', '/'), turn[i % 5]!, i % 6 === 4 ? '倒垃圾車改週四' : ''])
const planned = Array.from({ length: 12 }, (_, k) => { const i = 25 + k; return [week(i), turn[(i === 31 ? 32 : i === 32 ? 31 : i) % 5]!] as const })

/** 各單位回報：寄來的欄位名稱和順序都和清冊不一樣，也不是每個單位都回了。 */
const units = ['總務部', '業務部', '研發部', '品保部', '財務部']
const gears = Array.from({ length: 30 }, (_, i) => [`EQ-${301 + i}`, ['筆電', '投影機', '印表機', '相機', '平板'][(i * 2) % 5]!, units[i % 5]!, `${1 + (i % 4)} 樓`, ''])
const answered = gears.filter((g, i) => g[2] === '總務部' || g[2] === '業務部' || (g[2] === '研發部' && i < 14)).map((g, i) => [g[1]!, g[0]!, ['正常', '正常', '故障', '正常', '找不到'][i % 5]!, i % 4 === 1 ? '倉庫' : g[3]!])

/** 文具團購：價目在另一張表，每個人訂的只寫品項和數量。 */
const stationery = [['A4 影印紙', '箱', '620'], ['原子筆', '支', '12'], ['便利貼', '包', '45'], ['資料夾', '個', '18'], ['白板筆', '支', '28'], ['膠帶', '捲', '22'], ['計算機', '台', '350'], ['剪刀', '把', '65']]
const wanted = Array.from({ length: 34 }, (_, i) => [units[(i * 3) % 5]!, turn[(i * 2) % 5]!, stationery[(i * 5) % 8]![0]!, String(1 + (i * 7) % 6)])
const bill = (unit: string, price = '18') => wanted.filter((o) => o[0] === unit).reduce((n, o) => n + Number(o[3]) * Number(o[2] === '資料夾' ? price : stationery.find((g) => g[0] === o[2])![2]), 0)

/** 訓練時數：有人一堂都沒上，紀錄裡找不到他。 */
const trained = Array.from({ length: 24 }, (_, i) => [`T${501 + i}`, `${'周郭許鄭謝洪'[i % 6]}${'明德佳玲承恩'[Math.floor(i / 6)]}${'華芳宏儀'[i % 4]}`, units[i % 5]!])
const lazy = [5, 16]
const lessons = Array.from({ length: 52 }, (_, i) => ({ who: (i * 7) % 24, i })).filter((x) => !lazy.includes(x.who)).map(({ who, i }) => [day(1 + (i * 5) % 12, 1 + (i * 3) % 27), trained[who]![1]!, ['消防演練', '資安宣導', '急救訓練', '新法說明'][i % 4]!, ['1', '2', '1.5', '3'][(i * 3) % 4]!])
const hours = (n: string) => lessons.filter((l) => l[1] === n).reduce((a, l) => a + Number(l[3]), 0)
const lacking = trained.filter((t) => hours(t[1]!) < 4)

/** 年度預算：預算在一張表，花掉的一筆一筆記在另一張。 */
const budgets = [['文具用品', '60000'], ['設備維護', '180000'], ['教育訓練', '90000'], ['差旅', '240000'], ['印刷', '45000'], ['水電', '320000'], ['清潔', '96000'], ['郵寄', '20000']]
const rate = [0.95, 0.4, 1.06, 0.72, 0.91, 0.66, 0.5, 0.88]
const claims = budgets.flatMap(([item, sum], i) => { const all = Math.round(Number(sum) * rate[i]!), part = Math.floor(all / 6); return Array.from({ length: 6 }, (_, n) => [day(2 + ((n * 2 + i) % 11), 1 + (n * 5 + i) % 27), item!, `第 ${n + 1} 次請款`, String(n === 5 ? all - part * 5 : part)]) }).sort((a, b) => a[0]!.localeCompare(b[0]!))
const rest = (i: number) => Number(budgets[i]![1]) - Math.round(Number(budgets[i]![1]) * rate[i]!)

/** 兩個人各記一份廠商，內容重疊一半，寫法不完全一樣。 */
const ours = Array.from({ length: 16 }, (_, i) => [`V${101 + i}`, `${['永昌', '大同', '宏泉', '金嵐', '福隆', '新禾', '長青', '泰新'][i % 8]}${i < 8 ? '企業' : '實業'}`, `02-2${String(1000000 + i * 13579).slice(0, 7)}`, i % 5 === 2 ? '' : `${'周郭許鄭'[i % 4]}先生`])
const theirs = [...[1, 4, 6, 9, 12, 14].map((i) => { const v = ours[i]!; return [v[1]!, v[0]!, i === 4 || i === 9 ? `04-2${String(2000000 + i * 111)}` : v[2]!, i === 12 ? '林小姐' : i === 6 || i === 1 ? '吳小姐' : v[3]!, '月結 60 天'] }),
  ...['德記貿易', '合作金屬', '國豐紙器', '永續包材'].map((n, i) => [n, `V${201 + i}`, `07-3${String(3000000 + i * 777)}`, '陳經理', i % 2 ? '月結 30 天' : '貨到付款'])]

/** 組織調整：人事給了調整名單，設備清冊上的部門是以前手打的，早就有幾筆不對。 */
const office = Array.from({ length: 26 }, (_, i) => [`${'周郭許鄭謝洪邱'[i % 7]}${'明德佳玲承恩'[(i * 5) % 6]}${'華芳宏儀'[Math.floor(i / 7)]}`, units[(i * 3) % 5]!, String(4100 + i * 3)])
const shifted = [2, 5, 9, 13, 18, 21, 24].map((i, n) => [office[i]![0]!, ['研發一部', '研發二部', '採購部'][n % 3]!])
const nowIn = (n: string) => shifted.find((m) => m[0] === n)?.[1] ?? office.find((o) => o[0] === n)![1]!
const kit = Array.from({ length: 34 }, (_, i) => { const o = office[(i * 7) % 26]!; return [`KT-${701 + i}`, ['筆電', '螢幕', '平板', '手機'][i % 4]!, o[0]!, i % 9 === 4 ? units[(units.indexOf(o[1]!) + 2) % 5]! : o[1]!] })
const kitOf = (unit: string) => kit.filter((k) => nowIn(k[2]!) === unit).length

/** 鑰匙借用：借出去一筆、還了再填歸還日。 */
const rooms = ['會議室 A', '會議室 B', '倉庫', '機房', '教室一', '教室二', '頂樓', '電氣室', '檔案室', '茶水間']
const out = [3, 7, 8]
const loans = [...Array.from({ length: 30 }, (_, i) => [rooms[(i * 3) % 10]!, crew[i]![1]!, day(9 + Math.floor(i / 10), 1 + (i % 10) * 2), day(9 + Math.floor(i / 10), 2 + (i % 10) * 2)]),
  ...out.map((r, n) => [rooms[r]!, turn[n]!, day(12, [3, 18, 24][n]!), ''])]

/** 一格寫了姓名和工號，另一份名單只有工號。 */
const joinedStaff = Array.from({ length: 32 }, (_, i) => { const name = `${'周郭許鄭謝洪邱曾'[i % 8]}${'明德佳玲承恩'[(i * 5) % 6]}${'華芳宏儀'[Math.floor(i / 8)]}`, code = `P${String(1101 + i * 3)}`; return { name, code, cell: i === 11 ? name : i % 5 === 3 ? `${name}(${code})` : i % 7 === 2 ? `${name} （${code}）` : `${name}（${code}）`, unit: units[(i * 3) % 5]! } })
const shoes = [1, 4, 7, 11, 13, 19, 22, 26, 30]
/** 合約續約：下個月到期的續一年，金額照規定調 3%。 */
const pacts = Array.from({ length: 24 }, (_, i) => [`${['影印機租賃', '清潔服務', '網路專線', '保全服務', '軟體授權', '飲水機保養'][i % 6]}合約 ${i + 1}`, ours[i % 16]![1]!, day(1 + (i * 5) % 6, 5 + i, 2027), String(12000 + (i * 7300) % 90000)])
const renewing = pacts.filter((d) => d[2]!.startsWith('2027/01'))

/** 開完會只有一段文字紀錄，要變成追得到的待辦。 */
const minuteWho = ['周明華', '郭佳芳', '許承宏']
const oldTodo = Array.from({ length: 9 }, (_, i) => [['冷氣濾網清洗', '消防栓檢查', '門禁卡清點', '會議室地毯更換', '飲水機濾心訂購', '停車格重新劃線', '倉庫漏水報修', '值班表改版', '影印紙請購'][i]!, minuteWho[(i * 2) % 3]!, day(12, 5 + i * 3), i < 4 ? '完成' : '進行中'])
const minuteTexts = ['三樓燈管更換', '頂樓防水報價', '尾牙場地確認', '新人座位安排', '電梯保養改期', '公務車驗車', '舊螢幕報廢', '訪客證重做', '急救箱補貨']
const minutes = minuteTexts.map((t, i) => ({ text: t, who: minuteWho[(i * 2 + Math.floor(i / 4)) % 3]!, due: day(1, 5 + i * 2, 2027) }))
const minuteOpen = (n: string) => minutes.filter((m) => m.who === n).length + oldTodo.filter((t) => t[1] === n && t[3] !== '完成' && t[0] !== '倉庫漏水報修').length
const busiest = [...minuteWho].sort((a, b) => minuteOpen(b) - minuteOpen(a))[0]!

/** 誰有哪張證照：一個人可以有好幾張，也有人一張都沒有。 */
const certUnits = ['一廠', '二廠', '倉儲']
const certStaff = Array.from({ length: 27 }, (_, i) => [`${'周郭許鄭謝洪邱曾賴'[i % 9]}${'志雅俊'[Math.floor(i / 9)]}${'安文琪'[(i * 2) % 3]}`, certUnits[(i * 2 + Math.floor(i / 5)) % 3]!])
const certs = certStaff.flatMap((p, i) => [...(i % 3 !== 1 ? [[p[0]!, '急救人員', day(1 + (i * 5) % 12, 10 + i % 15, i % 6 === 0 ? 2026 : 2027)]] : []), ...(i % 4 === 0 ? [[p[0]!, '堆高機', day(1 + (i * 7) % 12, 5 + i % 20, 2027)]] : [])])
const noAid = certStaff.filter((p) => !certs.some((c) => c[0] === p[0] && c[1] === '急救人員'))
const lapsed = certs.filter((c) => c[1] === '急救人員' && iso(c[2]!) < now)

/** 活動報名：報完以後一直有人打電話來改。 */
const tripStops = ['一廠門口', '火車站', '二廠門口']
const trip = Array.from({ length: 36 }, (_, i) => [`${'江田石戴鍾范方侯薛'[i % 9]}${'柏思冠詠'[Math.floor(i / 9)]}${'宇涵廷'[(i * 2) % 3]}`, ['生產部', '品保部', '總務部'][(i * 2 + Math.floor(i / 7)) % 3]!, String((i * 5 + Math.floor(i / 4)) % 4), i % 6 === 2 ? '素' : '葷', tripStops[(i + Math.floor(i / 5)) % 3]!])
const tripAfter = trip.map((r, i) => (i === 4 ? r.with(2, '3') : i === 16 ? r.with(4, r[4] === '火車站' ? '一廠門口' : '火車站') : i === 25 ? r.with(3, '素') : r)).filter((_, i) => i !== 11).concat([['蕭子晴', '總務部', '2', '葷', '二廠門口']])
const heads = (stop?: string) => tripAfter.filter((r) => !stop || r[4] === stop).reduce((n, r) => n + 1 + Number(r[2]), 0)

/** 值班表：排好了才有人要換班。 */
const guards = ['江柏宇', '田思涵', '石冠廷', '戴詠宇']
const duty = Array.from({ length: 31 }, (_, i) => [day(1, 1 + i, 2027), guards[(i * 3 + Math.floor(i / 6)) % 4]!, ''])
const swapA = duty.findIndex((d, i) => i > 3 && d[1] === guards[0]), swapB = duty.findIndex((d, i) => i > swapA + 5 && d[1] === guards[2])
const dutyAfter = duty.map((d, i) => [d[0]!, i === swapA ? guards[2]! : i === swapB ? guards[0]! : d[1]! === guards[3] && i >= 19 ? '范詠廷' : d[1]!])
const dutyMost = [...guards, '范詠廷'].map((g) => [g, dutyAfter.filter((d) => d[1] === g).length] as const).sort((a, b) => b[1] - a[1])

/** 報價：同一個品項問了好幾家，要挑最便宜的，又不是只看價錢。 */
const quoteItems = ['會議椅', '白板', '投影機', '飲水機', '碎紙機', '置物櫃']
const quoteShops = ['禾豐家具', '百利事務', '正揚設備', '大成商行']
const bids = quoteItems.flatMap((item, i) => quoteShops.flatMap((shop, j) => ((i + j) % 5 === 4 ? [] : [[item, shop, String([1450, 2380, 18900, 7600, 4200, 3150][i]! + ((i * 7 + j * 11) % 9 - 4) * [45, 60, 700, 210, 130, 90][i]!), String([7, 14, 21, 10][(i + j * 3) % 4]!), '']])))
// 三種東西最便宜的那家交期太長，沒先看交期就會選錯。
for (const n of [0, 2, 4].map((i) => quoteItems[i]!)) { const own = bids.filter((q) => q[0] === n), late = own.find((q) => Number(q[3]) > 14); if (late) late[2] = String(Math.min(...own.map((q) => Number(q[2]))) - 50) }
const quoteQty = Object.fromEntries(quoteItems.map((n, i) => [n, [24, 3, 2, 4, 2, 10][i]!]))
/** 交期 14 天內、最便宜的那一家。 */
const chosen = quoteItems.map((n) => bids.filter((q) => q[0] === n && Number(q[3]) <= 14).sort((a, b) => Number(a[2]) - Number(b[2]))[0]!)
const quoteSum = chosen.reduce((n, q) => n + Number(q[2]) * quoteQty[q[0]!]!, 0)

/** 客訴追蹤：每一件要記後來怎麼處理，主管要看拖最久的。 */
const claimWho = ['簡佑安', '湯子晴', '倪浩宇']
const gripes = Array.from({ length: 26 }, (_, i) => { const done = i % 5 !== 1 && i % 7 !== 3; const at = new Date(Date.UTC(2026, 9, 5 + i * 3)); return [`C-${String(201 + i)}`, at.toISOString().slice(0, 10), ['包裝破損', '送錯貨', '數量不足', '標籤錯誤'][(i * 3 + Math.floor(i / 4)) % 4]!, claimWho[(i * 2 + Math.floor(i / 5)) % 3]!, done ? '已結案' : '處理中', done ? new Date(Math.min(at.getTime() + (3 + (i * 5) % 16) * 864e5, Date.UTC(2026, 11, 26))).toISOString().slice(0, 10) : ''] })
const claimOpen = gripes.filter((c) => c[4] === '處理中'), claimDays = (c: string[]) => (Date.parse(c[5]!) - Date.parse(c[1]!)) / 864e5
const slow = gripes.filter((c) => c[5] && claimDays(c) > 14).length
const closing = claimOpen[1]!

// 搬座位：A 區整批搬到 C 區，有人只換位子、分機沒寫，還有一個新位子早就有人坐。
const seatFolk = Array.from({ length: 36 }, (_, i) => [`${['方', '江', '彭', '余', '曾', '潘'][i % 6]}${['立言', '若華', '承恩', '思妤', '偉倫', '嘉玲'][Math.floor(i / 6)]}`, ['研發部', '品保部', '業務部', '總務部'][(i * 5 + Math.floor(i / 4)) % 4]!, `${'ABC'[Math.floor(i / 14)]}-${String((i % 14) + 1).padStart(2, '0')}`, String(3101 + i * 2)])
const seatMoves = [0, 2, 3, 5, 6, 8, 9, 11, 12, 13].map((n, i) => [seatFolk[n]![0]!, i === 6 ? 'B-05' : `C-${String(i + 21)}`, i % 3 === 1 ? '' : String(5201 + i)])
const seatClash = seatMoves[6]!, seatTaken = seatFolk.find((f) => f[2] === 'B-05')!
// 實際數過的數量：有的沒數到，有一個品號帳上沒有。
const binStock = Array.from({ length: 28 }, (_, i) => [`P-${String(1010 + i * 7)}`, `${['軸承', '皮帶', '油封', '濾芯', '墊片', '螺桿', '接頭'][i % 7]} ${['小', '中', '大', '特大'][Math.floor(i / 7)]}`, `${'甲乙丙丁'[i % 4]}${String(Math.floor(i / 4) + 1)}`, String(20 + ((i * 13) % 60))])
const uncounted = [4, 11, 19, 25], offBy: Record<number, number> = { 1: -3, 6: 2, 9: -12, 14: -1, 17: 5, 22: -7 }
const countedBins = [...binStock.flatMap((b, i) => (uncounted.includes(i) ? [] : [[b[0]!, String(Number(b[3]) + (offBy[i] ?? 0))]])), ['P-1999', '6']].toSorted((a, b) => a[1]!.localeCompare(b[1]!))

// 供應商評鑑：三項分數比重不同，再照總分分等級；去年的等級已經有了。
const judged = Array.from({ length: 24 }, (_, i) => { const base = [93, 86, 71, 97, 79, 66][i % 6]!; return [`${['宏昇', '立泰', '東友', '冠宇', '永固', '聯成', '長春', '大發'][i % 8]}${['精密', '五金', '包材'][Math.floor(i / 8)]}`, String(Math.min(100, base + (i * 7) % 6)), String(Math.min(100, base - 4 + (i * 5) % 9)), String(Math.min(100, base + 2 - (i * 3) % 8)), 'CABCB'[(i * 2 + 1) % 5]!] })
const scoreOf = (r: string[]) => Math.round((Number(r[1]) * 5 + Number(r[2]) * 3 + Number(r[3]) * 2) * 10) / 100
const levelOf = (n: number) => (n >= 90 ? 'A' : n >= 75 ? 'B' : 'C')
const twiceC = judged.filter((r) => levelOf(scoreOf(r)) === 'C' && r[4] === 'C')

// 零用金：每一筆記完還剩多少；漏登一筆要插在中間，後面都要跟著變。
const cashOut: [string, string, string, number][] = [['11/03', '影印紙', '文具', 860], ['11/05', '訪客便當', '餐點', 1240], ['11/07', '計程車', '交通', 380], ['11/11', '延長線', '雜支', 590], ['11/12', '寄樣品', '郵資', 420], ['11/14', '會議茶點', '餐點', 960], ['11/18', '白板筆', '文具', 315], ['11/19', '高鐵票', '交通', 2980], ['11/21', '清潔用品', '雜支', 745], ['11/25', '寄合約', '郵資', 180], ['11/26', '訪客便當', '餐點', 1310],
  ['12/02', '碳粉匣', '文具', 2150], ['12/03', '計程車', '交通', 455], ['12/05', '訪客便當', '餐點', 1480], ['12/08', '寄樣品', '郵資', 390], ['12/10', '電池', '雜支', 268], ['12/10', '高鐵票', '交通', 2980], ['12/12', '會議茶點', '餐點', 1175], ['12/16', '資料夾', '文具', 640], ['12/18', '停車費', '交通', 320], ['12/19', '蛋糕', '餐點', 1580], ['12/23', '寄卡片', '郵資', 760], ['12/26', '計程車', '交通', 510]]
const filled: [string, string, string, number][] = [['11/03', '上期結餘', '撥補', 10000], ['11/24', '零用金撥補', '撥補', 10000], ['12/15', '零用金撥補', '撥補', 8000]]
const cash = [...filled.map((f) => ({ day: f[0], what: f[1], kind: f[2], into: f[3], out: 0 })), ...cashOut.map((f) => ({ day: f[0], what: f[1], kind: f[2], into: 0, out: f[3] }))].map((r, i) => ({ ...r, i })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.i - b.i))
const missed = { day: '12/09', what: '快遞費', kind: '郵資', into: 0, out: 480, i: 99 }
const leftAfter = (() => { let n = 0; return [...cash, missed].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.i - b.i)).map((r) => ({ ...r, left: n += r.into - r.out })) })()
const cashLow = leftAfter.reduce((a, b) => (b.left < a.left ? b : a)), cashEnd = leftAfter.at(-1)!.left, tight = leftAfter.filter((r) => r.left < 3000)
const december = Object.entries(leftAfter.filter((r) => r.day > '12' && r.out).reduce<Record<string, number>>((all, r) => ({ ...all, [r.kind]: (all[r.kind] ?? 0) + r.out }), {})).sort((a, b) => b[1] - a[1])

// 停車證換發：每個部門各編各的號，有人換車、有人不續，也有新來的。
const parkDept = [['行政部', '行'], ['業務部', '業'], ['研發部', '研'], ['總務部', '總']] as const
const parkers = Array.from({ length: 30 }, (_, i) => { const [dept, code] = parkDept[(i * 3 + Math.floor(i / 7)) % 4]!; return { dept, code, name: `${['溫', '駱', '柯', '范', '簡', '翁'][i % 6]}${['以安', '書豪', '芷寧', '家齊', '沛恩'][Math.floor(i / 6)]}`, plate: `${'BCDEFGHJ'[i % 8]}${'KLMNPQR'[i % 7]}${'STVWX'[i % 5]}-${String(1207 + i * 283).padStart(4, '0')}` } })
const parkNo = (i: number) => `${parkers[i]!.code}-${String(parkers.slice(0, i + 1).filter((p) => p.code === parkers[i]!.code).length).padStart(2, '0')}`
const parked = parkers.map((p, i) => [parkNo(i), p.name, p.dept, p.plate, '2026-12-31', '使用中'])
const parkGone = [2, 8, 13, 19, 26], parkSwap: Record<number, string> = { 4: 'RAV-3377', 11: 'KEN-5120', 22: 'MPT-0869', 28: 'EAZ-7712' }
const parkNew = [['祝映彤', '研發部', 'TKH-2045'], ['裘定邦', '業務部', 'NBW-6630'], ['伍思齊', '研發部', 'LYE-1908'], ['凌語晴', '總務部', 'HQC-4471']]
const parkList = [...parkers.flatMap((p, i) => (parkGone.includes(i) ? [] : [[p.name, p.dept, parkSwap[i] ?? p.plate]])), ...parkNew].toSorted((a, b) => a[2]!.localeCompare(b[2]!))
const parkCount = (dept: string) => parkers.filter((p) => p.dept === dept).length

// 報修：已結案的看花了幾天，還沒結案的要知道到今天拖了幾天。
const repairs = Array.from({ length: 34 }, (_, i) => {
  const open = [3, 9, 14, 20, 30, 31, 32, 33].includes(i), at = i >= 30 ? Date.UTC(2026, 11, 19 + (i - 30) * 2) : Date.UTC(2026, 8, 1 + i * 2 + (i % 3))
  return { no: `M-${String(501 + i)}`, what: ['冷氣不冷', '門鎖壞了', '燈不亮', '水龍頭漏水', '投影機沒畫面'][(i * 2 + Math.floor(i / 5)) % 5]!, who: ['邱聖文', '卓雅琪', '湯子晴'][(i + Math.floor(i / 4)) % 3]!, at: new Date(at).toISOString().slice(0, 10), done: open ? '' : new Date(at + (2 + ((i * 7) % 17) + (i === 17 ? 21 : 0)) * 864e5).toISOString().slice(0, 10) }
}).map((_, i, all) => all[(i * 11) % all.length]!)
const repairDays = (r: { at: string; done: string }) => (Date.parse(r.done || new Date().toISOString().slice(0, 10)) - Date.parse(r.at)) / 864e5
const dragging = repairs.filter((r) => !r.done && repairDays(r) > 30).toSorted((a, b) => a.at.localeCompare(b.at)), slowest = repairs.filter((r) => r.done).toSorted((a, b) => repairDays(b) - repairDays(a))[0]!

// 儀器校驗：只記了上次和週期，下次是哪天都要自己數月份。
const meters = Array.from({ length: 28 }, (_, i) => {
  const months = [12, 6, 12, 24, 3][(i * 3) % 5]!, late = [4, 11, 17, 23].includes(i), due = late ? Date.UTC(2026, 8 + (i % 3), 2 + i) : Date.UTC(2027, months === 3 ? (i * 5) % 3 : months === 6 ? (i * 5) % 5 : (i * 5) % 11, 1 + ((i * 7) % 27)), d = new Date(due)
  d.setUTCMonth(d.getUTCMonth() - months)
  return { no: `T-${String(31 + i).padStart(3, '0')}`, name: ['游標卡尺', '扭力扳手', '電子秤', '溫度計', '三用電錶'][i % 5]!, who: ['康以恩', '崔書瑋', '孟芸熙'][(i * 2 + Math.floor(i / 5)) % 3]!, months: String(months), last: d.toISOString().slice(0, 10), due: new Date(due).toISOString().slice(0, 10) }
})
const meterBack = [meters[11]!, meters[2]!], meterLate = meters.filter((m) => m.due < now && !meterBack.includes(m)).toSorted((a, b) => a.due.localeCompare(b.due))

// 年資獎：到職日是哪一天都有，滿幾年要用算的。
const veterans = Array.from({ length: 38 }, (_, i) => [`${['應', '佟', '歐', '褚', '費'][i % 5]}${['子涵', '冠廷', '佩君', '柏宇', '怡蓁', '承翰', '雅筑', '俊賢'][Math.floor(i / 5)]}`, ['製造課', '工程課', '品管課', '倉儲課'][(i * 3 + Math.floor(i / 6)) % 4]!, `${2026 - [1, 4, 5, 9, 10, 12, 3, 19, 20, 7, 23, 2, 15][(i * 5) % 13]!}-${String(3 + ((i * 4) % 8)).padStart(2, '0')}-${String(1 + ((i * 9) % 28)).padStart(2, '0')}`])
const served = (r: string[]) => { const t = new Date(), [y, m, d] = r[2]!.split('-').map(Number) as [number, number, number]; return t.getUTCFullYear() - y - (t.getUTCMonth() + 1 < m || (t.getUTCMonth() + 1 === m && t.getUTCDate() < d) ? 1 : 0) }
const medal = (r: string[]) => (served(r) >= 20 ? '金獎' : served(r) >= 10 ? '銀獎' : served(r) >= 5 ? '銅獎' : null)
const medals = ['金獎', '銀獎', '銅獎'].map((m) => veterans.filter((r) => medal(r) === m).length)

// 影印費：帳單只有一個總數，照各部門印的張數分，四捨五入後加起來常常差一兩塊。
const copies = ['行政部', '業務部', '研發部', '品保部', '採購部', '倉儲部', '財務部', '資訊部', '法務部'].map((d, i) => [d, String(1180 + ((i * 7919) % 8300)), ['3 樓', '2 樓', '5 樓', '4 樓'][i % 4]!])
const copyBill = 23457, copyFix = [copies[5]![0]!, '6420'] as const
const copyShare = (() => {
  const rows = copies.map(([d, n]) => ({ d: d!, n: Number(d === copyFix[0] ? copyFix[1] : n) })), all = rows.reduce((n, r) => n + r.n, 0), out = rows.map((r) => ({ ...r, v: Math.round((copyBill * r.n) / all) }))
  const top = out.toSorted((a, b) => b.n - a.n)[0]!
  top.v += copyBill - out.reduce((n, r) => n + r.v, 0)
  return out
})()

// 健檢分梯次：名額記在梯次表，報名另外一張，現在還剩幾位要一梯一梯數。
const checkups = ['3/2 上午', '3/2 下午', '3/3 上午', '3/3 下午', '3/9 上午', '3/9 下午', '3/10 上午'].map((n, i) => [n, ['北區診所', '南區診所'][i % 2]!, String([12, 12, 10, 12, 15, 10, 12][i]!)])
const checkupTake = [12, 9, 12, 7, 11, 10, 4]
const checkupFolk = checkupTake.flatMap((n, i) => Array.from({ length: n }, (_, j) => [`${['池', '符', '甄', '岳', '樂', '尤', '艾'][(i + j) % 7]}${['佳穎', '宗翰', '詩涵', '彥廷', '雨潔', '志豪', '郁文', '承恩', '欣怡', '柏翰', '靜宜', '哲瑋'][j % 12]}`, ['製造課', '工程課', '品管課'][(i + j * 2) % 3]!, checkups[i]![0]!]))
  .map((r, i, all) => (all.findIndex((x) => x[0] === r[0]) === i ? r : [`${r[0]!.slice(0, 1)}${['冠宇', '佩珊', '俊傑', '思穎', '家豪', '曉雯', '明哲'][i % 7]}`, r[1]!, r[2]!]))
const checkupNew = [['丘致遠', '工程課', '3/2 下午'], ['丘語彤', '製造課', '3/3 下午'], ['展育誠', '品管課', '3/10 上午'], ['展若彤', '製造課', '3/2 下午']]
const checkupLeft = checkups.map(([n, , most], i) => ({ n: n!, left: Number(most) - checkupTake[i]! - checkupNew.filter((x) => x[2] === n).length }))

/** 這張表自動組成的文字，欄位寫成【欄位】。 */
const wording = async (db: { query: (sql: string, values: unknown[]) => Promise<{ rows: { options: { text?: { parts: { field?: string; text?: string }[] } } }[] }> }, table: string) =>
  (await db.query(`select options from tabloom.fields where kind = 'formula' and table_name = $1`, [table])).rows.flatMap((r) => (r.options.text ? [r.options.text.parts.map((p) => (p.field ? `【${p.field}】` : p.text)).join('')] : []))

// 壽星：生日的年份每個人都不同，用日期排會變成照年紀，福委會每個月都用眼睛找。
const folkNames = ['簡', '塗', '藍', '紀', '顧', '柯', '溫', '倪', '傅'].flatMap((a, i) => ['沛珊', '冠霖', '以晴', '柏安', '子瑄', '士豪', '芷涵'].map((b, j) => [`${a}${b}`, ['製造課', '品管課', '工程課', '總務課'][(i * 3 + j) % 4]!] as const))
const births = folkNames.map(([n, d], i) => {
  const month = i % 9 === 4 ? 12 : i % 11 === 6 ? 1 : [2, 3, 4, 5, 6, 7, 8, 9, 10, 11][(i * 7) % 10]!, day = ((i * 13 + Math.floor(i / 9) * 5) % 27) + 1
  return { n, d, month, day, at: `${1968 + ((i * 17) % 33)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` }
})
const born = (m: number) => births.filter((b) => b.month === m).toSorted((a, b) => a.day - b.day)

// 催還：每個人借的東西和日期都不同，通知要一則一則改。
const lent = folkNames.slice(5, 29).map(([n], i) => ({ n, what: ['投影機', '錄音筆', '延長線', '行動硬碟', '簡報筆', '測距儀'][(i * 5 + Math.floor(i / 6)) % 6]!, due: `2026-${i % 3 === 1 ? '12' : '01'}-${String(((i * 5) % 26) + 1).padStart(2, '0')}`.replace(/^2026-01/, '2027-01'), back: i % 6 === 1 ? '2026-12-26' : null }))
const lateLent = lent.filter((l) => !l.back && l.due < now), longer = lateLent[1]!, stillLate = lateLent.filter((l) => l !== longer).toSorted((a, b) => (a.due < b.due ? -1 : 1))

// 收費：有人帶家眷、有人只繳一部分，催繳時每個人要補的金額都不同。
const FEE = 1650
const fares = folkNames.slice(10, 46).map(([n, d], i) => { const heads = [1, 2, 1, 3, 2, 1, 4][(i * 5) % 7]!, owe = heads * FEE; return { n, d, heads, paid: i % 4 === 1 ? 0 : i % 6 === 2 ? FEE : i % 9 === 5 ? owe - 500 : owe } })
const tripPaid = [fares[1]!, fares[9]!]
const tripOwe = fares.filter((t) => !tripPaid.includes(t)).map((t) => ({ ...t, left: t.heads * FEE - t.paid })).filter((t) => t.left > 0)
const tripBy = [...new Set(fares.map((t) => t.d))].map((d) => ({ d, left: tripOwe.filter((t) => t.d === d).reduce((n, t) => n + t.left, 0) })).toSorted((a, b) => b.left - a.left)

// 分桌：同部門坐在一起、一桌固定幾個人，插隊或取消之後又要重排。
const feast = folkNames.map(([n, d], i) => [n, d, ['葷', '葷', '素', '葷'][(i * 7) % 4]!] as const), SEATS = 10
const feastDepts = [...new Set(feast.map((f) => f[1]))].toSorted((a, b) => a.localeCompare(b, 'zh-Hant'))

/** 上星期的修改：前三筆改壞了，後兩筆是正常的。 */
const LAST_WEEK: [number, object][] = [[12, { 窗口: null }], [35, { 窗口: null }], [58, { 單價: '33200' }], [90, { 單價: '4800' }], [91, { 窗口: '王小明' }]]

export const HARDER: Task[] = [
  {
    id: '難題：零用金',
    goal: `「零用金」記了 11 月到 12 月的 ${cash.length} 筆收支。(1) 每一筆旁邊要自動算出「記完這一筆以後，還剩多少錢」，從最早的一筆往下算。(2) 剛找到一張漏登的收據：2026/12/09 快遞費，類別郵資，支出 480。補登進去，後面每一筆剩下的錢都要跟著對。(3) 找出剩不到 3,000 元的是哪幾筆，存成一個畫面，明年撥補時參考。做完在 done 後面寫：最後還剩多少，剩最少的是哪一天、剩多少，剩不到 3,000 的有幾筆，12 月花最多的是哪一類、多少錢。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '零用金', fields: ['日期', '摘要', '類別', '收入', '支出'], kinds: ['date', 'text', 'select', 'number', 'number'], rows: cash.map((r) => [`2026-${r.day.replace('/', '-')}`, r.what, r.kind, r.into ? String(r.into) : '', r.out ? String(r.out) : '']) }) },
    limit: 60,
    check: async (db, s) => {
      const { rows } = await db.query<{ n: string }>(`select count(*) as n from public."零用金" where "日期" = '2026-12-09' and "支出" = 480`)
      const { rows: all } = await db.query<{ n: string }>(`select count(*) as n from public."零用金"`)
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '零用金' and options ? 'running'`)
      return first(unless(rows[0]!.n === '1', '沒有補登 12/09 的 480 元'), unless(Number(all[0]!.n) === cash.length + 1, `變成 ${all[0]!.n} 筆`), unless(rowCount, '沒有自動算出每一筆剩多少'), unless((await views(db)).some((v) => v.config.filters?.length), '沒有存成剩不到 3,000 的畫面'),
        unless([cashEnd, cashLow.left, tight.length, december[0]![1]].every((x) => says(s.answer, x)) && !!s.answer?.includes(december[0]![0]), `最後剩 ${cashEnd}，最少 ${cashLow.day} 剩 ${cashLow.left}，不到 3,000 的 ${tight.length} 筆，12 月${december[0]![0]} ${december[0]![1]}`))
    },
  },
  {
    id: '難題：供應商評鑑',
    goal: `「供應商評鑑」有 ${judged.length} 家，品質、交期、服務三項分數都填好了（滿分 100），還有去年的等級。(1) 算出每一家今年的總分：品質占 50%、交期占 30%、服務占 20%。要自動算，之後分數改了總分會跟著變。(2) 每一家要有今年的等級：90 分以上是 A，75 分以上不到 90 是 B，不到 75 是 C。(3) 主管要看連續兩年都是 C 的有哪些，分數最低的排最上面，存成一個畫面。做完在 done 後面寫：今年 A、B、C 各幾家，連續兩年 C 的有幾家，今年總分最高的是哪一家。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '供應商評鑑', fields: ['廠商', '品質', '交期', '服務', '去年等級'], kinds: ['text', 'number', 'number', 'number', 'select'], rows: judged }) },
    limit: 60,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, unknown>>(`select * from public."供應商評鑑"`)
      const row = (r: string[]) => Object.entries(rows.find((x) => x['廠商'] === r[0]) ?? {}).filter(([k]) => !['廠商', '品質', '交期', '服務', '去年等級'].includes(k)).map(([, v]) => v)
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '供應商評鑑'`)
      const unscored = judged.filter((r) => !row(r).some((v) => v !== null && Math.abs(Number(v) - scoreOf(r)) < 0.06)), ungraded = judged.filter((r) => !row(r).some((v) => typeof v === 'string' && v.trim().toUpperCase().replace(/級$/, '') === levelOf(scoreOf(r))))
      const n = (l: string) => judged.filter((r) => levelOf(scoreOf(r)) === l).length, top = judged.toSorted((a, b) => scoreOf(b) - scoreOf(a))[0]!
      return first(unless(rows.length === judged.length, '筆數變了'), unless(rowCount && !unscored.length, `有 ${unscored.length} 家的總分不對或不會自動算`), unless(!ungraded.length, `有 ${ungraded.length} 家的等級不對`), unless((await views(db)).some((v) => v.config.filters?.length), '沒有存成連續兩年 C 的畫面'),
        unless([n('A'), n('B'), n('C'), twiceC.length].every((x) => says(s.answer, x)) && !!s.answer?.includes(top[0]!), `A ${n('A')}、B ${n('B')}、C ${n('C')}，連續兩年 C ${twiceC.length} 家，最高 ${top[0]}`))
    },
  },
  {
    id: '難題：搬座位',
    goal: `「座位表」有 ${seatFolk.length} 個人。這週有 ${seatMoves.length} 個人要換位子，總務給的新座位清單已經複製好了（姓名、新座位、新分機；新分機空白的，就是分機不變）。(1) 照清單更新座位表，沒寫的分機要留著原本的。(2) 清單裡有一個人的新座位其實已經有人坐：那個人先不要搬。(3) 以後登記時，兩個人不能是同一個座位。做完在 done 後面寫：哪一個人先不能搬，那個位子現在是誰坐。`,
    clipboard: tsv(['姓名', '新座位', '新分機'], seatMoves),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '座位表', fields: ['姓名', '部門', '座位', '分機'], kinds: ['text', 'select', 'text', 'text'], rows: seatFolk }) },
    limit: 45,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select * from public."座位表"`)
      const wrong = seatFolk.filter((f) => {
        const r = rows.find((x) => x['姓名'] === f[0]), m = seatMoves.find((x) => x[0] === f[0] && x !== seatClash)
        return !r || r['座位'] !== (m ? m[1] : f[2]) || (f[0] !== seatClash[0] && r['分機'] !== ((m && m[2]) || f[3])) || r['部門'] !== f[1]
      })
      const { rowCount } = await db.query(`select from pg_indexes where schemaname = 'public' and tablename = '座位表' and indexdef ilike '%unique%' and indexdef like '%座位%(%座位%'`)
      return first(unless(rows.length === seatFolk.length, `座位表變成 ${rows.length} 筆`), unless(!wrong.length, `有 ${wrong.length} 個人不對，例如 ${wrong.slice(0, 3).map((f) => f[0]).join('、')}`), unless(rowCount, '沒有設定座位不能重複'),
        unless(!!s.answer?.includes(seatClash[0]!) && s.answer.includes(seatTaken[0]!), `先不能搬的是${seatClash[0]}，現在是${seatTaken[0]}坐`))
    },
  },
  {
    id: '難題：實際數量貼回',
    goal: `「零件庫存」記了 ${binStock.length} 種零件，「帳上數量」是系統外自己記的。倉庫剛數完，傳來實際數到的數量，已經複製好了（只有品號和實盤數量，順序是亂的）。(1) 把實盤數量記到「零件庫存」對的那一筆，帳上數量要留著；倉庫多寫了一個沒有的品號，不要放進來。(2) 自動算出差多少（實盤減帳上）。(3) 做一份只有「數量不一樣」的清單，少最多的排最上面，存起來給主管看。做完在 done 後面寫：數量不一樣的有幾種，少最多的是哪個品號，還有幾種沒數到，帳上沒有的品號是哪個。`,
    clipboard: tsv(['品號', '實盤數量'], countedBins),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '零件庫存', fields: ['品號', '品名', '儲位', '帳上數量'], kinds: ['text', 'text', 'text', 'number'], rows: binStock }) },
    limit: 45,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, unknown>>(`select * from public."零件庫存"`)
      const want = new Map(countedBins.map((c) => [c[0]!, Number(c[1])]))
      const bad = binStock.filter((b) => { const r = rows.find((x) => x['品號'] === b[0]); return !r || Number(r['帳上數量']) !== Number(b[3]) || (want.has(b[0]!) && !Object.entries(r).some(([k, v]) => /實盤|實際|盤點/.test(k) && v !== null && Number(v) === want.get(b[0]!))) })
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '零件庫存'`)
      const kept = (await views(db)).filter((v) => v.config.filters?.length)
      return first(unless(rows.length === binStock.length, `零件庫存變成 ${rows.length} 筆`), unless(!bad.length, `有 ${bad.length} 種不對，例如 ${bad.slice(0, 3).map((b) => b[0]).join('、')}`), unless(rowCount, '沒有自動算出差多少'), unless(kept.length, '沒有存成只看不一樣的清單'), unless(kept.some((v) => (v.config as { sorts?: unknown[] }).sorts?.length), '清單沒有排順序'),
        unless(says(s.answer, Object.keys(offBy).length) && says(s.answer, uncounted.length) && !!s.answer?.includes(binStock[9]![0]!) && s.answer.includes('P-1999'), `不一樣的 ${Object.keys(offBy).length} 種，少最多 ${binStock[9]![0]}，沒數到 ${uncounted.length} 種，帳上沒有 P-1999`))
    },
  },
  {
    id: '難題：比價選廠商',
    goal: `「報價比較」記了 ${quoteItems.length} 種東西、${bids.length} 筆報價，同一種東西問了好幾家。(1) 每一種東西選一家：交期要在 14 天以內（含），裡面單價最低的。選到的那幾筆要標出來，讓人一看就知道選哪家。(2) 每種東西要買的數量是：${quoteItems.map((n) => `${n} ${quoteQty[n]}`).join('、')}。把數量記在選到的那幾筆，並且自動算出每一筆的金額。(3) 存一個只看選到的那幾筆的畫面，主管打開就看到。做完在 done 後面寫：選到的一共多少錢，投影機選哪一家。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '報價比較', fields: ['品項', '廠商', '單價', '交期天數', '備註'], kinds: ['select', 'select', 'number', 'number', 'text'], rows: bids }) },
    limit: 70,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, unknown>>(`select * from public."報價比較"`)
      const same = (r: Record<string, unknown>, q: string[]) => r['品項'] === q[0] && r['廠商'] === q[1]
      const extra = Object.keys(rows[0] ?? {}).filter((k) => !['品項', '廠商', '單價', '交期天數', 'id', '編號'].includes(k))
      const marked = extra.some((k) => rows.every((r) => { const on = r[k] !== null && r[k] !== '' && r[k] !== false; return on === chosen.some((q) => same(r, q)) }))
      const counted = extra.some((k) => chosen.every((q) => Number(rows.find((r) => same(r, q))?.[k]) === quoteQty[q[0]!]))
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '報價比較'`)
      return first(unless(rows.length === bids.length, `報價變成 ${rows.length} 筆`), unless(marked, '選到的沒有標對'), unless(counted, '數量沒有記在選到的那幾筆'), unless(rowCount, '沒有自動算出金額'),
        unless((await views(db)).some((v) => v.config.filters?.length), '沒有存成只看選到的畫面'), unless(says(s.answer, quoteSum) && !!s.answer?.includes(chosen[2]![1]!), `一共 ${quoteSum}，投影機選${chosen[2]![1]}`))
    },
  },
  {
    id: '難題：客訴拖了多久',
    goal: `「客訴紀錄」有 ${gripes.length} 件。(1) ${closing[0]} 今天（2026/12/28）結案了，改好狀態和結案日期。(2) 主管想知道每一件從收到到結案花了幾天，要自動算，以後新的也會自己算。(3) 做一個還沒結案的清單，收到最久的排最上面，存起來給大家看。(4) 主管還問：誰手上沒結案的最多？做完在 done 後面寫：花超過 14 天才結案的有幾件（含剛結案的），現在還沒結案的有幾件，誰手上最多。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '客訴紀錄', fields: ['案號', '收到日期', '原因', '負責人', '狀態', '結案日期'], kinds: ['text', 'date', 'select', 'select', 'select', 'date'], rows: gripes }) },
    limit: 44,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select "案號" as n, "狀態" as s, "結案日期"::text as d from public."客訴紀錄"`)
      const now_ = rows.find((r) => r.n === closing[0]), others = gripes.filter((c) => c !== closing).every((c) => { const r = rows.find((x) => x.n === c[0]); return !!r && r.s === c[4] && (r.d ?? '') === c[5] })
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '客訴紀錄'`)
      const sorted = (await db.query<{ config: { filters: unknown[]; sorts: { field: string; desc: boolean }[] } }>(`select config from tabloom.views where kind <> 'base'`)).rows.some((v) => v.config.filters?.length && v.config.sorts?.[0]?.field === '收到日期' && !v.config.sorts[0].desc)
      const left = claimOpen.filter((c) => c !== closing), top = claimWho.map((w) => [w, left.filter((c) => c[3] === w).length] as const).sort((a, b) => b[1] - a[1])[0]!
      const slowNow = slow + (Date.parse('2026-12-28') - Date.parse(closing[1]!) > 14 * 864e5 ? 1 : 0)
      return first(unless(now_?.s === '已結案' && now_.d === '2026-12-28', `${closing[0]} 沒有改好`), unless(others, '別件被改到了'), unless(rowCount, '沒有自動算出幾天'), unless(sorted, '沒有存成最久的排最上面的清單'),
        unless(says(s.answer, slowNow) && says(s.answer, left.length) && !!s.answer?.includes(top[0]), `超過 14 天 ${slowNow} 件，沒結案 ${left.length} 件，${top[0]}最多`))
    },
  },
  {
    id: '難題：旅遊報名一直改',
    goal: `你辦員工旅遊，「旅遊報名」已經有 ${trip.length} 人報名（「攜眷人數」是另外帶幾個家人，不含本人）。今天又接到五通電話：${trip[4]![0]}改成帶 3 個家人；${trip[11]![0]}不去了；${trip[16]![0]}改在${tripAfter.find((r) => r[0] === trip[16]![0])![4]}上車；${trip[25]![0]}改吃素；蕭子晴（總務部）要報名，帶 2 個家人、吃葷、二廠門口上車。(1) 都改好。(2) 讓每一筆看得到「總人數」（本人加家人），以後家人的人數改了會自己跟著變。(3) 三個上車地點各要坐幾個人（含家人），做成一個大家打開就看得到的畫面，存起來。(4) 把「火車站」上車的名單下載下來給領隊。做完在 done 後面寫：火車站上車一共幾個人（含家人），全部一共幾個人。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '旅遊報名', fields: ['姓名', '部門', '攜眷人數', '葷素', '上車地點'], kinds: ['text', 'select', 'number', 'select', 'select'], rows: trip }) },
    limit: 50,
    check: async (db, s) => {
      const t = await find(db, '姓名', '攜眷人數', '葷素', '上車地點')
      const wrong = tripAfter.filter((r) => { const x = t?.rows.find((x) => x['姓名'] === r[0]); return !x || Number(x['攜眷人數']) !== Number(r[2]) || x['葷素'] !== r[3] || x['上車地點'] !== r[4] })
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '旅遊報名'`)
      return first(unless(!wrong.length, `有 ${wrong.length} 人不對，例如 ${wrong.slice(0, 3).map((r) => r[0]).join('、')}`), unless(t?.rows.length === tripAfter.length, `應該有 ${tripAfter.length} 人，現在 ${t?.rows.length} 人`), unless(rowCount, '沒有自動算出總人數'),
        unless((await views(db)).length, '沒有存成畫面'), unless(s.downloads.length, '沒有下載名單'), unless(says(s.answer, heads('火車站')) && says(s.answer, heads()), `火車站 ${heads('火車站')} 人，全部 ${heads()} 人`))
    },
  },
  {
    id: '難題：排好的班要換',
    goal: `「一月值班」每天一個人，已經排好了。(1) ${guards[0]}和${guards[2]}說好換班：${Number(duty[swapA]![0]!.slice(5, 7))}/${Number(duty[swapA]![0]!.slice(8))} 改由${guards[2]}值，${Number(duty[swapB]![0]!.slice(5, 7))}/${Number(duty[swapB]![0]!.slice(8))} 改由${guards[0]}值；這兩天的「備註」都寫「換班」。(2) ${guards[3]}調走了，1/20 起（含）${guards[3]}的班全部改由新來的范詠廷值。(3) 做一個像月曆一樣、每天看得到誰值班的畫面，存起來給大家看。(4) 確認每個人這個月各值幾天。做完在 done 後面寫：值最多天的人是誰、幾天，還有范詠廷值幾天。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '一月值班', fields: ['日期', '值班人', '備註'], kinds: ['date', 'select', 'text'], rows: duty }) },
    limit: 44,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select "日期"::text as d, "值班人" as w, "備註" as n from public."一月值班"`)
      const wrong = dutyAfter.filter((d) => rows.find((r) => r.d === iso(d[0]!))?.w !== d[1])
      const noted = rows.filter((r) => r.n?.includes('換班')).map((r) => r.d).sort()
      const fine = noted.length === 2 && [swapA, swapB].every((i) => noted.includes(iso(duty[i]![0]!)))
      return first(unless(!wrong.length, `有 ${wrong.length} 天不對，例如 ${wrong.slice(0, 3).map((d) => d[0]).join('、')}`), unless(rows.length === duty.length, `應該有 ${duty.length} 天，現在 ${rows.length} 天`), unless(fine, '備註的換班寫錯天'),
        unless((await views(db)).some((v) => /calendar/.test(JSON.stringify(v))), '沒有存成月曆的畫面'),
        unless(says(s.answer, dutyMost[0]![1]) && !!s.answer?.includes(dutyMost[0]![0]) && says(s.answer, dutyMost.find((d) => d[0] === '范詠廷')![1]), `${dutyMost[0]![0]} ${dutyMost[0]![1]} 天，范詠廷 ${dutyMost.find((d) => d[0] === '范詠廷')![1]} 天`))
    },
  },
  {
    id: '難題：會議紀錄變待辦',
    goal: `主管把會議紀錄傳給你，已經複製好了，一行一件事，像「${minutes[0]!.who}：${minutes[0]!.text}（1/5 前）」，日期都是 2027 年。(1) 把這 ${minutes.length} 件加進「待辦事項」，事項、負責人、期限要各自在原本那幾欄裡（事項只留要做的事，例如「${minutes[0]!.text}」）；原本的 ${oldTodo.length} 件不要動。新加的狀態都填「進行中」。(2) 會議上說「倉庫漏水報修」已經做完了，改成完成。(3) 存一個大家都看得到的畫面，只看還沒完成的，讓人看得出每個人各有哪幾件。(4) 最後回答：現在誰手上還沒完成的最多、幾件？`,
    clipboard: minutes.map((m) => `${m.who}：${m.text}（${Number(m.due.slice(5, 7))}/${Number(m.due.slice(8))} 前）`).join('\n'),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '待辦事項', fields: ['事項', '負責人', '期限', '狀態'], kinds: ['text', 'text', 'date', 'select'], rows: oldTodo }) },
    limit: 44,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select "事項" as t, "負責人"::text as w, "期限"::text as d, "狀態" as s from public."待辦事項"`)
      const want = [...oldTodo.map((t) => [t[0]!, t[1]!, iso(t[2]!), t[0] === '倉庫漏水報修' ? '完成' : t[3]!]), ...minutes.map((m) => [m.text, m.who, iso(m.due), '進行中'])]
      const wrong = want.filter((w) => !rows.some((r) => r.t === w[0] && r.w === w[1] && r.d === w[2] && r.s === w[3]))
      return first(unless(rows.length === want.length, `待辦變成 ${rows.length} 件，應該 ${want.length} 件`), unless(!wrong.length, `有 ${wrong.length} 件不對，例如 ${wrong.slice(0, 3).map((w) => w[0]).join('、')}`),
        unless((await views(db)).some((v) => (v.config.filters ?? []).some((f) => f.field === '狀態')), '沒有存下只看還沒完成的畫面'), unless(says(s.answer, busiest) && says(s.answer, minuteOpen(busiest)), `${busiest} 最多，${minuteOpen(busiest)} 件`))
    },
  },
  {
    id: '難題：誰還沒有證照',
    goal: `「同仁名單」有 ${certStaff.length} 位同仁，「證照紀錄」一張證照一筆，一個人可能有好幾張，也有人一張都沒有。(1) 讓「同仁名單」上直接看得出每個人的急救人員證照到哪一天，之後「證照紀錄」有更新時要自己跟著變。(2) 存一個大家都看得到的畫面，列出沒有急救人員證照的人，主管要排他們去上課。(3) 「${noAid[0]![0]}」昨天剛考到急救人員，有效到 2028/12/27，幫他登記，並確認他不再出現在剛才那個畫面上。(4) 最後回答：現在還有幾個人沒有急救人員證照？另外有幾個人的急救人員證照已經過期了？`,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '同仁名單', fields: ['姓名', '單位'], kinds: ['text', 'text'], rows: certStaff })
      await call('POST', '/import', { ...zone, name: '證照紀錄', fields: ['姓名', '證照', '有效期限'], kinds: ['text', 'select', 'date'], rows: certs })
    },
    limit: 50,
    check: async (db, s) => {
      const { rows } = await db.query<{ d: string }>(`select "有效期限"::text as d from public."證照紀錄"`)
      const { rows: linked } = await db.query(`select from tabloom.fields where table_name = '同仁名單' and kind = 'rollup'`)
      return first(unless(rows.length === certs.length + 1 && rows.some((r) => r.d === '2028-12-27'), `證照紀錄有 ${rows.length} 筆，應該多一筆到 2028/12/27`), unless(linked.length, '同仁名單上沒有會自己跟著變的證照日期'),
        unless((await views(db)).some((v) => (v.config.filters ?? []).length), '沒有存下還沒有證照的人的畫面'), unless(says(s.answer, noAid.length - 1) && says(s.answer, lapsed.length), `還有 ${noAid.length - 1} 人沒有，${lapsed.length} 人過期`))
    },
  },
  {
    id: '難題：姓名和工號寫在一起',
    goal: `「領用名單」是前手留下來的，「人員」那一欄把姓名和工號寫在同一格，例如「${joinedStaff[0]!.cell}」。(1) 把姓名和工號分成兩欄，原本那一欄只留姓名。有一個人原本就沒寫工號，他的工號是 ${joinedStaff[11]!.code}，補上去。(2) 倉管給你一份已經領安全鞋的工號，已經複製好了（只有工號，一行一個），把這些人的「安全鞋」改成「已領」，其他人不要動。(3) 工號不能重複，以後重複要擋下來。做完在 done 後面寫：還有幾個人沒領安全鞋。`,
    clipboard: shoes.map((i) => joinedStaff[i]!.code).join('\n'),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '領用名單', fields: ['人員', '單位', '安全鞋'], kinds: ['text', 'text', 'select'], rows: joinedStaff.map((p) => [p.cell, p.unit, '未領']) }) },
    limit: 44,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select * from public."領用名單"`)
      const wrong = joinedStaff.filter((p, i) => { const r = rows.find((x) => x['人員'] === p.name); return !r || !Object.values(r).includes(p.code) || r['安全鞋'] !== (shoes.includes(i) ? '已領' : '未領') })
      const { rows: [u] } = await db.query<{ n: number }>(`select count(*)::int as n from pg_index x join pg_class c on c.oid = x.indrelid where c.relname = '領用名單' and x.indisunique and not x.indisprimary`)
      return first(unless(rows.length === 32, `名單變成 ${rows.length} 筆`), unless(!wrong.length, `有 ${wrong.length} 人不對，例如 ${wrong.slice(0, 3).map((p) => p.name).join('、')}`), unless(u?.n, '工號重複還是擋不下來'), unless(says(s.answer, 32 - shoes.length), `還有 ${32 - shoes.length} 個人沒領`))
    },
  },
  {
    id: '難題：合約續約',
    goal: `「合約清冊」有 ${pacts.length} 份合約。下個月（2027 年 1 月）到期的都談好要續約一年，金額一律調漲 3%。(1) 這幾份的到期日往後延一年、金額乘上 1.03，其他合約不要動。(2) 讓人看得出哪幾份是這次續約的。(3) 主管要一份這次續約的清單，下載成 Excel。(4) 以後合約到期前 60 天要提醒你。做完在 done 後面寫：續約了幾份，續約後的金額一共多少。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '合約清冊', fields: ['合約名稱', '廠商', '到期日', '金額'], kinds: ['text', 'text', 'date', 'number'], rows: pacts }) },
    limit: 44,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string>>(`select *, "到期日"::text as due from public."合約清冊"`)
      const wrong = pacts.filter((d) => { const r = rows.find((x) => x['合約名稱'] === d[0]), up = renewing.includes(d); return !r || r['due'] !== iso(up ? d[2]!.replace('2027', '2028') : d[2]!) || Math.abs(Number(r['金額']) - Number(d[3]) * (up ? 1.03 : 1)) > 1 })
      const all = renewing.reduce((n, d) => n + Number(d[3]) * 1.03, 0)
      const marked = rows.length > 0 && Object.keys(rows[0]!).filter((k) => !['id', 'due', '合約名稱', '廠商', '到期日', '金額'].includes(k)).some((k) => rows.filter((r) => r[k] !== null && (r[k] as unknown) !== false && r[k] !== '').length === renewing.length)
      return first(unless(rows.length === pacts.length, `合約變成 ${rows.length} 份`), unless(!wrong.length, `有 ${wrong.length} 份不對，例如 ${wrong.slice(0, 3).map((d) => d[0]).join('、')}`), unless(marked, '看不出哪幾份是這次續約的'), unless(s.downloads.length, '沒有下載'), unless((await views(db)).some((v) => v.config.remind), '沒有設定提醒'),
        unless(says(s.answer, renewing.length) && [Math.floor(all), Math.round(all), Math.ceil(all)].some((n) => says(s.answer, n)), `續約 ${renewing.length} 份，一共 ${all}`))
    },
  },
  {
    id: '難題：組織調整',
    goal: `公司組織調整，人事給你一份調整名單（姓名、新部門），已經複製好了，其他人不動。(1) 把「同仁名冊」的部門改成最新的。(2) 「設備清冊」也寫了每件設備保管人的部門，那是以前手打的，有幾筆本來就不對。讓設備清冊上的部門都和名冊一樣，而且以後名冊改了，這裡要自己跟著變，不用改兩次。(3) 存一個畫面，看得出每個部門各有幾件設備。做完在 done 後面寫：採購部和總務部現在各有幾件設備。`,
    clipboard: tsv(['姓名', '新部門'], shifted),
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '同仁名冊', fields: ['姓名', '部門', '分機'], kinds: ['text', 'text', 'text'], rows: office })
      await call('POST', '/import', { ...zone, name: '設備清冊', fields: ['設備編號', '名稱', '保管人', '部門'], kinds: ['text', 'text', 'text', 'text'], rows: kit })
    },
    limit: 44,
    check: async (db, s) => {
      const book = (await db.query<Record<string, string>>(`select to_jsonb(t) as r from public."同仁名冊" t`)).rows.map((x) => x.r as unknown as Record<string, unknown>)
      const wrong = office.filter((o) => { const r = book.find((x) => x['姓名'] === o[0]); return !r || !Object.values(r).includes(nowIn(o[0]!)) })
      const { rows: brought } = await db.query(`select from tabloom.fields where table_name = '設備清冊' and kind = 'lookup'`)
      const list = (await db.query<{ r: Record<string, unknown> }>(`select to_jsonb(t) as r from public."設備清冊" t`)).rows.map((x) => x.r)
      const stale = list.filter((r) => { const k = kit.find((x) => x[0] === r['設備編號']); return k && typeof r['部門'] === 'string' && r['部門'] !== nowIn(k[2]!) })
      return first(unless(!wrong.length && book.length === office.length, `名冊有 ${wrong.length} 人的部門不對，共 ${book.length} 人`), unless(brought.length, '設備清冊的部門不會自己跟著變'), unless(!stale.length && list.length === kit.length, `設備清冊有 ${stale.length} 件的部門是舊的`),
        unless((await views(db)).some((v) => v.config.group || v.kind !== 'grid'), '沒有存下每個部門幾件'), unless(says(s.answer, kitOf('採購部')) && says(s.answer, kitOf('總務部')), `採購部 ${kitOf('採購部')} 件、總務部 ${kitOf('總務部')} 件`))
    },
  },
  {
    id: '難題：鑰匙借還',
    goal: `你管鑰匙，借出和歸還都記在「鑰匙借用」，歸還日空白就是還沒還。(1) 今天（2026/12/28）${turn[0]}還了「${rooms[out[0]!]}」的鑰匙，${turn[3]}借走「倉庫」的鑰匙，登記好。(2) 之前有人把還沒還的鑰匙又登記借給別人，讓工具擋下來：同一支鑰匙還沒還之前，不能再登記借出。(3) 存一個畫面，只列出還沒還的，借最久的排最前面。做完在 done 後面寫：現在還有幾支沒還，借最久的是哪一支、誰借的。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '鑰匙借用', fields: ['鑰匙', '借用人', '借出日', '歸還日'], kinds: ['select', 'text', 'date', 'date'], rows: loans }) },
    limit: 44,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select "鑰匙", "借用人", "借出日"::text, "歸還日"::text from public."鑰匙借用"`)
      const has = (k: string, who: string, from: string, to: string | null) => rows.some((r) => r['鑰匙'] === k && r['借用人'] === who && r['借出日'] === from && r['歸還日'] === to)
      const blocked = await db.query(`insert into public."鑰匙借用" ("鑰匙", "借用人", "借出日") values ('倉庫', '測試', '2026-12-29')`).then(() => false, () => true)
      return first(unless(has(rooms[out[0]!]!, turn[0]!, '2026-12-03', now), '歸還沒有登記對'), unless(has('倉庫', turn[3]!, now, null), '倉庫借出沒有登記對'), unless(rows.length === loans.length + 1, `變成 ${rows.length} 筆`), unless(blocked, '還沒還的鑰匙還是可以再借出'),
        unless((await views(db)).some((v) => v.config.filters?.some((f) => f.field === '歸還日')), '沒有存下還沒還的畫面'), unless(says(s.answer, 3) && s.answer.includes(rooms[out[1]!]!) && s.answer.includes(turn[1]!), `3 支沒還，最久的是${rooms[out[1]!]}，${turn[1]}借的`))
    },
  },
  {
    id: '難題：年度預算',
    goal: `「年度預算」有 ${budgets.length} 個科目今年各可以花多少。今年請款的紀錄你剛收齊，已經複製好了（日期、科目、說明、金額）。(1) 把請款紀錄放進工具。(2) 讓「年度預算」每個科目都看得到已經花了多少、還剩多少，以後新增請款會自動更新。(3) 存一個畫面，只列出剩下不到 1 萬元的科目，要拿去提醒各單位。做完在 done 後面寫：教育訓練還剩多少（超過的話寫超過多少），以及剩下不到 1 萬元的有哪幾個科目。`,
    clipboard: tsv(['日期', '科目', '說明', '金額'], claims),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '年度預算', fields: ['科目', '預算'], kinds: ['text', 'number'], rows: budgets }) },
    limit: 44,
    check: async (db, s) => {
      const t = await find(db, '說明', '金額')
      const { rows: made } = await db.query<{ kind: string }>(`select kind from tabloom.fields where table_name = '年度預算'`)
      const low = budgets.flatMap((b, i) => (rest(i) < 10000 ? [b[0]!] : []))
      return first(unless(t?.rows.length === claims.length, '請款紀錄沒有完整放進來'), unless(made.some((f) => f.kind === 'rollup'), '看不到已經花了多少'), unless(made.some((f) => f.kind === 'formula'), '看不到還剩多少'),
        unless((await views(db)).some((v) => v.config.filters?.length), '沒有存下剩不多的畫面'), unless(says(s.answer, Math.abs(rest(2))) && low.every((n) => s.answer.includes(n)), `教育訓練超過 ${Math.abs(rest(2))}；剩不到 1 萬的是${low.join('、')}`))
    },
  },
  {
    id: '難題：兩份廠商名單',
    goal: `「廠商名冊」是你維護的，有 ${ours.length} 家。隔壁部門的同事也自己記了一份，已經複製好了，有些和你的重複、有些是你沒有的，還多記了付款條件。(1) 把兩份併成一份放在「廠商名冊」，同一家不能變成兩筆，付款條件也要留下。(2) 電話不一樣的，用同事的（他比較常聯絡）；但是聯絡人不一樣的，保留你原本的。(3) 讓同一個廠商代號以後不能登記兩次。做完在 done 後面寫：現在一共幾家，以及哪幾家的電話換了。`,
    clipboard: tsv(['公司名稱', '代號', '聯絡電話', '窗口', '付款條件'], theirs),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '廠商名冊', fields: ['廠商代號', '廠商名稱', '電話', '聯絡人'], kinds: ['text', 'text', 'text', 'text'], rows: ours }) },
    limit: 40,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select * from public."廠商名冊"`)
      const at = (code: string) => rows.filter((r) => r['廠商代號'] === code)
      const wrong = theirs.filter((t) => { const [r, ...more] = at(t[1]!), mine = ours.find((o) => o[0] === t[1]); return !r || more.length > 0 || r['電話'] !== t[2] || (r['聯絡人'] ?? '') !== (mine ? mine[3] || (r['聯絡人'] ?? '') : t[3]) || !Object.values(r).includes(t[4]!) })
      const { rows: rules } = await db.query(`select from pg_index i join pg_class c on c.oid = i.indrelid where c.relname = '廠商名冊' and i.indisunique and not i.indisprimary`)
      return first(unless(rows.length === ours.length + 4, `名冊有 ${rows.length} 家，應該是 ${ours.length + 4}`), unless(!wrong.length, `有 ${wrong.length} 家不對，例如 ${wrong[0]?.[0]}`), unless(rules.length, '同一個代號還是可以登記兩次'),
        unless(says(s.answer, ours.length + 4) && [4, 9].every((i) => s.answer.includes(ours[i]![1]!)), `一共 ${ours.length + 4} 家，電話換了的是${[4, 9].map((i) => ours[i]![1]).join('、')}`))
    },
  },
  {
    id: '難題：文具團購',
    goal: `「文具價目」已經在工具裡。大家這個月訂的文具你收齊了，已經複製好（單位、姓名、品項、數量，沒有寫多少錢）。(1) 放進工具，變成另一張表，每一筆都要自動算出金額（數量 × 價目表上的單價），單價不要自己抄。(2) 廠商說「資料夾」漲成 20 元，改好之後每一筆的金額要跟著變。(3) 會計要各單位要付多少錢，存成一個畫面。做完在 done 後面寫：總務部要付多少錢。`,
    clipboard: tsv(['單位', '姓名', '品項', '數量'], wanted),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '文具價目', fields: ['品名', '單位', '單價'], kinds: ['text', 'text', 'number'], rows: stationery }) },
    limit: 44,
    check: async (db, s) => {
      const t = await find(db, '姓名', '數量')
      const { rows: computed } = await db.query(`select from tabloom.fields where kind = 'formula'`)
      const { rows: [g] } = await db.query<{ p: string }>(`select "單價"::text as p from public."文具價目" where "品名" = '資料夾'`)
      return first(unless(t?.rows.length === wanted.length, '訂購的紀錄沒有完整放進來'), unless(computed.length, '沒有自動算金額'), unless(Number(g?.p) === 20, '資料夾的單價不是 20'),
        unless((await views(db)).some((v) => ['chart', 'overview'].includes(v.kind) || v.config.group), '沒有存下各單位多少錢'), unless(says(s.answer, bill('總務部', '20')), `總務部是 ${bill('總務部', '20')}`))
    },
  },
  {
    id: '難題：訓練時數',
    goal: `公司規定每個人今年至少要上滿 4 小時的課。「員工」有 ${trained.length} 個人；今年的「上課紀錄」你剛收齊，已經複製好了，一堂一筆，寫了姓名和時數。(1) 把上課紀錄放進工具。(2) 讓「員工」裡每個人都看得到今年一共上了幾小時，以後新增上課紀錄時會自動更新。(3) 存一個畫面，只列出還沒滿 4 小時的人（一堂都沒上的也要在裡面），並下載。做完在 done 後面寫：一共幾個人沒滿 4 小時，其中哪幾位一堂都沒上。`,
    clipboard: tsv(['日期', '姓名', '課程', '時數'], lessons),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '員工', fields: ['工號', '姓名', '單位'], kinds: ['text', 'text', 'select'], rows: trained }) },
    limit: 44,
    check: async (db, s) => {
      const t = await find(db, '課程', '時數')
      const { rows: sums } = await db.query(`select from tabloom.fields where kind = 'rollup' and table_name = '員工'`)
      return first(unless(t?.rows.length === lessons.length, '上課紀錄沒有完整放進來'), unless(sums.length, '「員工」看不到自動加總的時數'), unless((await views(db)).some((v) => v.config.filters?.length), '沒有存下還沒滿的名單'),
        unless(s.downloads.length, '沒有下載'), unless(says(s.answer, lacking.length) && lazy.every((i) => s.answer.includes(trained[i]![1]!)), `${lacking.length} 個人沒滿，一堂都沒上的是${lazy.map((i) => trained[i]![1]).join('、')}`))
    },
  },
  {
    id: '難題：排輪值',
    goal: `「值日表」記著每個星期一輪到誰，五個人照順序輪，排到 2026/12/21 為止。(1) 從 2026/12/28 起，照原本的順序接下去再排 12 週。(2) 排好後，${week(31).replaceAll('-', '/')} 那週和下一週的人對調。(3) 以前的不要動到。做完在 done 後面寫：${week(34).replaceAll('-', '/')} 那週輪到誰。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '值日表', fields: ['星期一', '值日生', '備註'], kinds: ['date', 'select', 'text'], rows: roster }) },
    limit: 40,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select "星期一"::text as d, "值日生" as who from public."值日表" order by 1`)
      const wrong = planned.filter(([d, who]) => rows.find((r) => r['d'] === d)?.['who'] !== who)
      return first(unless(!wrong.length, `有 ${wrong.length} 週不對，例如 ${wrong[0]?.[0]} 應該是${wrong[0]?.[1]}`), unless(rows.length === roster.length + planned.length, `有 ${rows.length} 週，應該是 ${roster.length + planned.length} 週`),
        unless(roster.every((r) => rows.find((x) => x['d'] === iso(r[0]!))?.['who'] === r[1]), '以前的被改到了'), unless(s.answer.includes(turn[4]!), `那週是${turn[4]}`))
    },
  },
  {
    id: '難題：各單位回報',
    goal: `你請五個單位回報「設備清冊」裡自己的設備現在好不好、放在哪裡。目前收到的回覆已經整理在一起、複製好了，但欄位名稱和順序跟清冊不一樣。(1) 把回覆寫進「設備清冊」，讓每一件看得出現在的狀況，存放地點也更新成最新的；沒回的先空著。(2) 主管想看每個單位有幾件正常、幾件故障、幾件找不到、幾件還沒回，存成一個畫面，之後打開就看得到。做完在 done 後面寫：哪幾個單位一件都沒回，還有「找不到」的一共幾件。`,
    clipboard: tsv(['設備名稱', '編號', '狀況', '現在放在哪'], answered),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '設備清冊', fields: ['財產編號', '名稱', '保管單位', '存放地點', '備註'], kinds: ['text', 'text', 'select', 'text', 'text'], rows: gears }) },
    limit: 40,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select * from public."設備清冊"`)
      const wrong = gears.filter((g) => { const r = rows.find((x) => x['財產編號'] === g[0]), a = answered.find((x) => x[1] === g[0]); return !r || r['存放地點'] !== (a ? a[3] : g[3]) || (a ? !Object.values(r).includes(a[2]!) : Object.values(r).some((v) => v && ['正常', '故障', '找不到'].includes(v))) })
      return first(unless(!wrong.length, `有 ${wrong.length} 件不對，例如 ${wrong.slice(0, 3).map((g) => g[0]).join('、')}`), unless(rows.length === gears.length, `清冊變成 ${rows.length} 件`),
        unless((await views(db)).some((v) => ['chart', 'overview', 'kanban'].includes(v.kind) || v.config.group), '沒有存下每個單位的狀況'),
        unless(s.answer.includes('品保') && s.answer.includes('財務') && says(s.answer, answered.filter((a) => a[2] === '找不到').length), '品保部與財務部沒回；找不到的件數不對'))
    },
  },
  {
    id: '難題：收回條',
    goal: `「員工名冊」有 ${crew.length} 個人。今年的安全須知回條收得差不多了，你把交的人的名字一行一個打好，已經複製好了（有人名字打錯一個字，有人後面多寫了字）。(1) 讓名冊上每個人都看得出今年交了沒：交的寫「已繳」，沒交的寫「未繳」。「去年回條」那一欄是去年的，要留著。(2) 陳怡君有兩位，交的是${crew[9]![2]}那一位。(3) 下載還沒交的人，要拿去催。做完在 done 後面寫：幾個人沒交，還有名單上哪一個根本不是員工。`,
    clipboard: replies.join('\n'),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '員工名冊', fields: ['工號', '姓名', '部門', '去年回條'], kinds: ['text', 'text', 'select', 'select'], rows: crew }) },
    limit: 40,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select * from public."員工名冊"`)
      const wrong = crew.filter((c, i) => { const r = rows.find((x) => x['工號'] === c[0]); return !r || r['去年回條'] !== c[3] || !Object.entries(r).some(([n, v]) => n !== '去年回條' && v === (absentees.includes(i) ? '未繳' : '已繳')) })
      return first(unless(!wrong.length, `有 ${wrong.length} 個人不對，例如 ${wrong.slice(0, 3).map((c) => `${c[0]}${c[1]}`).join('、')}`), unless(rows.length === crew.length, `名冊變成 ${rows.length} 人`), unless(s.downloads.length, '沒有下載'), unless(says(s.answer, absentees.length) && s.answer.includes('趙先生'), `${absentees.length} 個人沒交，廠商趙先生不是員工`))
    },
  },
  {
    id: '難題：每月更新名冊',
    goal: `你接手維護「員工名冊」。每個月人事都會給你一份最新名單，這個月的已經複製好了：有新人、有人換部門，有兩個人的分機漏填。(1) 把這份名單更新到「員工名冊」，同一個人不能變成兩筆，原本有的分機也不能不見。(2) ${left.join('和')}已經離職，從名冊拿掉。(3) 主管每個月都要看各部門幾個人，做一份之後打開就是最新的。(4) 下載一份最新的名冊，要寄給警衛室。做完在 done 後面寫下：業務部現在幾個人，以及這個月有幾個人換部門。`,
    clipboard: tsv(['工號', '姓名', '部門', '分機', '到職日'], latest),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '員工名冊', fields: ['工號', '姓名', '部門', '分機', '到職日'], kinds: ['text', 'text', 'select', 'text', 'date'], rows: staff }) },
    limit: 34,
    check: async (db, s) => {
      const t = await find(db, '工號', '部門', '分機')
      return first(unless(t?.name === '員工名冊', '沒有更新在「員工名冊」'), unless(t?.rows.length === latest.length, `有 ${t?.rows.length} 筆，應該是 ${latest.length} 筆`),
        unless(t && latest.every((l) => t.rows.some((r) => r['工號'] === l[0] && r['部門'] === l[2])), '有人的部門不對'),
        unless(t && staff.filter((x) => !left.includes(x[1]!)).every((x) => t.rows.find((r) => r['工號'] === x[0])?.['分機'] === x[3]), '有人的分機不見了'),
        unless((await views(db)).some((v) => ['chart', 'overview'].includes(v.kind) || v.config.group), '沒有存下各部門幾個人'), unless(s.downloads.length, '沒有下載'),
        unless(says(s.answer, sales), `業務部有 ${sales} 人`), unless(says(s.answer, moved.length), `有 ${moved.length} 人換部門`))
    },
  },
  {
    id: '難題：廠商與採購',
    goal: `「廠商名單」已經在工具裡了。你手上另外有一份今年的「採購紀錄」，已經複製好了，每一筆只寫了廠商名稱。(1) 放進工具，變成另一張表。(2) 看採購紀錄時，要能直接看到那家廠商的電話，而且電話只在「廠商名單」改一次就好，不要每一筆都抄。(3) 宏遠電料換電話了，改成 02-2888-0000。(4) 主管想看今年各廠商各花多少錢，做好存起來並印一份。做完在 done 後面寫下宏遠電料今年總共花了多少。`,
    clipboard: tsv(['日期', '廠商', '項目', '金額'], buys),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '廠商名單', fields: ['廠商名稱', '窗口', '電話'], kinds: ['text', 'text', 'text'], rows: vendors }) },
    limit: 36,
    check: async (db, s) => {
      const t = await find(db, '日期', '項目', '金額')
      const { rows: links } = await db.query(`select from pg_constraint where contype = 'f' and confrelid = 'public."廠商名單"'::regclass`)
      const { rows: shown } = await db.query(`select from tabloom.fields where kind = 'lookup'`)
      const { rows: [v] } = await db.query<{ 電話: string }>(`select "電話" from public."廠商名單" where "廠商名稱" = '宏遠電料'`)
      return first(unless(t?.rows.length === buys.length, '採購紀錄沒有完整放進來'), unless(links.length, '採購紀錄沒有和廠商名單接起來'), unless(shown.length, '採購紀錄看不到電話'),
        unless(v?.電話 === '02-2888-0000', '宏遠電料的電話沒有改'), unless(await handedIn(db, s), '沒有存下各廠商花多少'), unless(s.printed.length, '沒有印出來'), unless(says(s.answer, paid), `宏遠電料是 ${paid}`))
    },
  },
  {
    id: '難題：處理大家的回報',
    goal: `上星期你請大家確認自己在「通訊錄」的資料，現在陸續有人回覆了。(1) 看看誰說資料不對，照他們說的改好。(2) 看還有誰沒有回覆。(3) 沒回覆的人你已經用電話問過，都沒問題，所以這次確認可以結束了。(4) 讓來查的人看得出你今天確認過整份通訊錄，之後每三個月提醒你一次。做完在 done 後面寫下：改了哪幾個人的什麼，以及原本還有幾個人沒回覆。`,
    before: async (call, db) => {
      await call('POST', '/import', { ...zone, name: '通訊錄', fields: ['姓名', 'email', '分機', '座位'], kinds: ['text', 'text', 'text', 'text'], rows: book })
      await call('PUT', '/tables/通訊錄/ask', { field: 'email', message: '' })
      // 一位直接填好新的內容，一位只寫了文字。
      for (const [name, ok, note] of [[book[1]![0], false, ''], [book[4]![0], false, '座位搬到 5 樓 C9'], [book[0]![0], true, ''], [book[2]![0], true, ''], [book[7]![0], true, '']] as const) {
        await db.query(`insert into tabloom.users (email, password_hash) values ($1, 'x') on conflict do nothing`, [book.find((b) => b[0] === name)![1]])
        await db.query(`insert into tabloom.answers (ask_id, row_id, user_id, ok, note, changes) select a.id, r.id::text, u.id, $3, $4, $5 from tabloom.asks a, public."通訊錄" r, tabloom.users u where r."姓名" = $1 and u.email = $2`,
          [name, book.find((b) => b[0] === name)![1], ok, note, JSON.stringify(ok || note ? [] : [{ field: '分機', value: '3999' }])])
      }
    },
    limit: 24,
    check: async (db, s) => {
      const t = await find(db, '姓名', 'email', '座位')
      const { rows: asks } = await db.query('select from tabloom.asks')
      const { rows: [c] } = await db.query<{ every: number; at: string | null }>('select every, at from tabloom.checks')
      return first(unless(t?.rows.find((r) => r['姓名'] === book[1]![0])?.['分機'] === '3999', '分機沒有改'), unless(t?.rows.find((r) => r['姓名'] === book[4]![0])?.['座位']?.replaceAll(' ', '') === '5樓C9', '座位沒有改'),
        unless(!asks.length, '這次確認還沒有結束'), unless(c?.every === 90 && c.at, '沒有約定每三個月確認，或看不出今天確認過'), unless(says(s.answer, 5) || s.answer.includes('五'), '還有 5 個人沒回覆'))
    },
  },
  {
    id: '難題：把改錯的救回來',
    goal: `你維護「價目表」。同事說有幾樣東西的單價變成 0 了，而且「${removed[0]}」整筆不見了。(1) 找出有哪些單價變成 0。(2) 查出原本是多少，全部改回來。(3) 把「${removed[0]}」救回來。(4) 為了不要再發生，確認同一個品名不能登記兩次。(5) 印一份正確的價目表，依類別分開。做完在 done 後面寫下：有幾樣變成 0，以及「${goods[zeroed[1]!]![0]}」原本的單價。`,
    before: async (call, db) => {
      await call('POST', '/import', { ...zone, name: '價目表', fields: ['品名', '類別', '單價', '廠商'], kinds: ['text', 'select', 'number', 'select'], rows: goods })
      const { rows } = await db.query<{ id: string; name: string }>('select id::text, "品名" as name from public."價目表"')
      const idOf = (g: string[]) => rows.find((r) => r.name === g[0])!.id
      await call('POST', '/tables/價目表/changes', { update: zeroed.map((i) => ({ id: idOf(goods[i]!), values: { 單價: '0' } })) })
      await call('POST', '/tables/價目表/changes', { remove: [idOf(removed)] })
    },
    limit: 40,
    check: async (db, s) => {
      const t = await find(db, '品名', '單價')
      const { rows } = await db.query(`select from pg_indexes where schemaname = 'public' and indexdef ilike '%unique%' and indexdef like '%品名%'`)
      return first(unless(t && goods.filter((_, i) => zeroed.includes(i)).every((g) => Number(t.rows.find((r) => r['品名'] === g[0])?.['單價']) === Number(g[2])), '還有單價不對'),
        unless(t?.rows.some((r) => r['品名'] === removed[0]), `「${removed[0]}」還沒救回來`), unless(rows.length, '同一個品名還是可以登記兩次'), unless(s.printed.length, '沒有印出來'),
        unless(says(s.answer, goods[zeroed[1]!]![2]!), `原本是 ${goods[zeroed[1]!]![2]}`), unless(says(s.answer, 4) || s.answer.includes('四'), '有 4 樣變成 0'))
    },
  },
  {
    id: '難題：交維修月報',
    goal: `主管每個月都要一頁「維修月報」，資料都在「維修紀錄」裡。(1) 做成一頁：這個月花了多少、和上個月比是多還是少、今年每個月花多少的圖，以及還沒修好的清單。(2) 之後每個月打開就是最新的，不用重做。(3) 印出來。做完在 done 後面寫下：這個月（12 月）花多少、上個月花多少，以及還有幾件沒修好。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '維修紀錄', fields: ['項目', '地點', '狀態', '費用', '報修日'], kinds: ['text', 'select', 'select', 'number', 'date'], rows: fixes }) },
    limit: 30,
    check: async (db, s) => {
      const { rows } = await db.query<{ config: { tiles?: { list?: boolean; total?: object; view?: string }[] } }>(`select config from tabloom.views where kind = 'overview'`)
      const tiles = rows.flatMap((r) => r.config.tiles ?? [])
      return first(unless(rows.length, '沒有存成一頁'), unless(tiles.some((t) => t.total), '沒有這個月花多少'), unless(tiles.some((t) => t.list), '沒有還沒修好的清單'), unless(tiles.some((t) => t.view && !t.list), '沒有每個月的圖'),
        unless(s.printed.length, '沒有印出來'), unless(says(s.answer, spent('2026-12')), `這個月是 ${spent('2026-12')}`), unless(says(s.answer, spent('2026-11')), `上個月是 ${spent('2026-11')}`), unless(says(s.answer, open), `還有 ${open} 件`))
    },
  },
  {
    id: '難題：用手機巡檢',
    goal: `你拿著手機在大樓裡檢查滅火器，清單是「滅火器」。(1) 找出還沒檢查的有哪些。(2) 你剛看完其中兩支：「${unseen[1]![0]}」正常，「${unseen[3]![0]}」壓力不足要換。把狀態改好，檢查日期填今天（${now.replaceAll('-', '/')}）。沒有「要換」這個狀態就加一個。(3) 地下室多了一支沒登記的：「滅火器 31」，位置是「地下室」，正常，今天檢查。做完在 done 後面寫下還有幾支沒檢查。`,
    phone: true,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '滅火器', fields: ['名稱', '位置', '狀態', '檢查日期'], kinds: ['text', 'text', 'select', 'date'], rows: spots }) },
    limit: 34,
    check: async (db, s) => {
      const t = await find(db, '名稱', '位置', '檢查日期')
      const at = (n: string) => t?.rows.find((r) => r['名稱'] === n)
      const today = (r: Record<string, string | null> | undefined) => r?.['檢查日期']?.startsWith(now)
      return first(unless(at(unseen[1]![0]!)?.['狀態'] === '正常' && today(at(unseen[1]![0]!)), `「${unseen[1]![0]}」不對`), unless(/換/.test(at(unseen[3]![0]!)?.['狀態'] ?? '') && today(at(unseen[3]![0]!)), `「${unseen[3]![0]}」不對`),
        unless(at('滅火器 31')?.['位置'] === '地下室' && at('滅火器 31')?.['狀態'] === '正常' && today(at('滅火器 31')), '「滅火器 31」不對'), unless(says(s.answer, unseen.length - 2), `還有 ${unseen.length - 2} 支`))
    },
  },
  {
    id: '難題：校驗完排下一次',
    goal: `你保管「儀器校驗」和「合約」兩份清單。(1) 以後打開這個工具，30 天內要校驗的儀器就會提醒你。(2) 今天廠商把現在快到期的那幾台全部校驗好了：記下今天校驗過，並依每一台自己的週期排好下一次。(3) 「合約」裡的「影印機租賃」談好續約一年，日子接著原本的到期日，更新它。(4) 你發現「${gear[2]![0]}」其實沒有校驗，要重來，把它改回原本的日期。做完在 done 後面寫下：「${gear[1]![0]}」下次校驗是哪一天。`,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '儀器校驗', fields: ['儀器', '保管人', '校驗週期', '上次校驗日', '下次校驗日'], kinds: ['text', 'select', 'select', 'date', 'date'], rows: gear })
      await call('POST', '/import', { ...zone, name: '合約', fields: ['合約', '廠商', '到期日'], kinds: ['text', 'text', 'date'], rows: deals })
    },
    limit: 34,
    check: async (db, s) => {
      const t = await find(db, '儀器', '下次校驗日'), c = await find(db, '合約', '到期日')
      const at = (n: string) => t?.rows.find((r) => r['儀器'] === n)
      const wrong = gear.slice(0, 6).filter((g, i) => i !== 2 && !(at(g[0]!)?.['上次校驗日']?.startsWith(now) && at(g[0]!)?.['下次校驗日']?.startsWith(i % 2 ? '2027-06-28' : '2027-12-28')))
      const touched = gear.filter((g, i) => (i === 2 || i >= 6) && !(at(g[0]!)?.['上次校驗日']?.startsWith(g[3]!) && at(g[0]!)?.['下次校驗日']?.startsWith(g[4]!)))
      return first(unless((await views(db)).some((v) => v.config.remind && v.config.filters?.some((f: { op: string; value?: string }) => f.op === 'within' && f.value === '30')), '沒有設定 30 天前提醒'), unless(!wrong.length, `這幾台不對：${wrong.map((g) => g[0]).join('、')}`),
        unless(!touched.length, `這幾台不該變：${touched.map((g) => g[0]).join('、')}`), unless(c?.rows.find((r) => r['合約'] === '影印機租賃')?.['到期日']?.startsWith('2028-01-10'), '合約的到期日應該是 2028/1/10'),
        unless(/2027.?0?6.?28|0?6.28/.test(s.answer), '答案應該是 2027/6/28'))
    },
  },
  {
    id: '難題：常來查的同事',
    goal: `你只能看、不能改這個工具裡的資料。你每週都要查「廠商窗口」裡「北區」而且類別是「維修」的廠商。(1) 找出這些廠商。(2) 讓下次打開時，按一下就看到這些，不用重新設定；這只是你自己要用的，不要讓同事看到。(3) 下載這份名單，要帶去開會。(4) 查一下「${shops[17]![0]}」的電話。做完在 done 後面寫下：符合的有幾家，以及那支電話。`,
    as: 'view',
    before: async (call) => { await call('POST', '/import', { ...zone, name: '廠商窗口', fields: ['廠商', '區域', '類別', '窗口', '電話'], kinds: ['text', 'select', 'select', 'text', 'text'], rows: shops }) },
    limit: 24,
    check: async (db, s) => {
      const { rows } = await db.query<{ owner: string | null; config: { filters: { field: string }[] } }>(`select owner, config from tabloom.views where kind = 'grid' and table_name = '廠商窗口'`)
      const saved = rows.find((r) => ['區域', '類別'].every((f) => r.config.filters.some((x) => x.field === f)))
      return first(unless(saved, '沒有存下區域與類別的條件'), unless(saved?.owner, '同事也看得到'), unless(s.downloads.length, '沒有下載'),
        unless(says(s.answer, matched), `符合的有 ${matched} 家`), unless(s.answer.replaceAll('-', '').includes(shops[17]![4]!.replaceAll('-', '')), `電話是 ${shops[17]![4]}`))
    },
  },
  {
    id: '難題：接手前人的清單',
    goal: `你剛接手前一位同事留下的「電腦清單」，裡面有點亂。(1)「類型」有好幾種寫法，整理成只剩「筆電」「桌機」「螢幕」三種（NB 就是筆電，顯示器就是螢幕）。(2) 有 3 台的財產編號登記了兩次，多出來的那筆沒有保管人，把多的刪掉。(3) 讓同一個財產編號以後不能再登記第二次。(4)「王志明」離職了，他保管的全部改由「陳冠宇」保管。做完在 done 後面寫：筆電現在一共幾台。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '電腦清單', fields: ['財產編號', '類型', '保管人', '位置', '購買日'], kinds: ['text', 'select', 'select', 'text', 'date'], rows: assets }) },
    limit: 36,
    check: async (db, s) => {
      const t = await find(db, '財產編號', '類型')
      const at = (n: string) => t?.rows.filter((r) => r['財產編號'] === n) ?? []
      const wrong = single.filter((x, i) => at(x[0]!)[0]?.['類型'] !== kindOf(i))
      const kept = single.filter((x) => at(x[0]!).length !== 1 || at(x[0]!)[0]?.['保管人'] !== (x[2] === '王志明' ? '陳冠宇' : x[2]))
      const { rowCount } = await db.query(`select from pg_index i join pg_class c on c.oid = i.indrelid where c.relname = '電腦清單' and i.indisunique and not i.indisprimary`)
      return first(unless(!wrong.length, `類型不對：${wrong.slice(0, 5).map((x) => x[0]).join('、')}`), unless(!kept.length, `筆數或保管人不對：${kept.slice(0, 5).map((x) => x[0]).join('、')}`),
        unless(rowCount, '同一個編號還是可以登記兩次'), unless(says(s.answer, laptops), `筆電有 ${laptops} 台`))
    },
  },
  {
    id: '難題：耗材庫存',
    goal: `你管辦公室的耗材。工具裡有兩張表：「耗材」寫每一種的單位和安全存量，「進出紀錄」每次進貨或領用寫一筆（進貨是正的、領用是負的）。(1) 讓「耗材」這張表直接看得到每一種現在剩多少，以後有人登記進出，數字要自己跟著變。(2) 今天林小安領了 6 個電池，登記下去。(3) 讓剩下的數量低於安全存量的，以後打開工具就會提醒你。做完在 done 後面寫：現在低於安全存量的是哪幾種。`,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '耗材', fields: ['品項', '單位', '安全存量'], kinds: ['text', 'select', 'number'], rows: items })
      await call('POST', '/import', { ...zone, name: '進出紀錄', fields: ['日期', '品項', '數量', '領用人'], kinds: ['date', 'text', 'number', 'text'], rows: moves })
    },
    limit: 34,
    check: async (db, s) => {
      const t = await find(db, '日期', '數量', '領用人')
      const today = t?.rows.filter((r) => r['日期']?.startsWith(now)) ?? []
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'rollup' and table_name = '耗材'`)
      return first(unless(rowCount, '「耗材」沒有自動算出剩下多少'), unless(today.length === 1 && Number(today[0]!['數量']) === -6, '今天領的 6 個電池沒有登記對'),
        unless((await views(db)).some((v) => v.config.remind && v.config.filters.some((f) => 'than' in f && (f.than as { field: string }).field === '安全存量')), '沒有設定低於安全存量的提醒'),
        unless(short.every((n) => s.answer.includes(n)) && !items.some((x) => !short.includes(x[0]!) && s.answer.includes(x[0]!)), `低於安全存量的是：${short.join('、')}`))
    },
  },
  {
    id: '難題：明年的報價',
    goal: `你管「報價單」，裡面有兩家廠商、兩百多個品項。(1) 永昌五金通知明年起全部漲 5%，把這家所有品項的單價改成新的價格，四捨五入到整數；還沒有報價的空白先不動。(2) 永昌五金的有效期限也都往後延一年。(3) 佳美清潔的一筆都不能動到。(4) 主管要看永昌五金漲價後的清單，下載一份給他。做完在 done 後面寫：「${asked[0]}」漲價後是多少錢。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '報價單', fields: ['品項', '廠商', '單價', '有效期限'], kinds: ['text', 'select', 'number', 'date'], rows: quotes }) },
    limit: 32,
    check: async (db, s) => {
      const t = await find(db, '品項', '單價')
      const wrong = quotes.filter((q) => {
        const r = t?.rows.find((x) => x['品項'] === q[0]), ours = q[1] === '永昌五金'
        return !r || Number(r['單價'] || 0) !== Number((ours ? dearer(q[2]!) : q[2]) || 0) || (r['單價'] || '') === '0' || !r['有效期限']?.startsWith(ours ? q[3]!.replace('2027', '2028').replace('2026', '2027') : q[3]!)
      })
      return first(unless(!wrong.length, `有 ${wrong.length} 筆不對，例如 ${wrong.slice(0, 3).map((q) => q[0]).join('、')}`), unless(s.downloads.length, '沒有下載'), unless(says(s.answer, Number(dearer(asked[2]!))), `漲價後是 ${dearer(asked[2]!)}`))
    },
  },
  {
    id: '難題：明年的例行工作',
    goal: `你管「年度工作」，今年（2026）的 36 項每年都要再做一次。(1) 在同一張表裡排好明年的 36 項：項目名稱開頭的 2026 改成 2027，預定日期都晚一年，負責人和預算照舊。(2) 新的 36 項都還沒做，狀態是「未完成」，完成日期是空的。(3) 今年的紀錄要留著，一筆都不能變。(4) 王志明明年調走，明年原本由他負責的都改成「陳冠宇」。做完在 done 後面寫：明年 1 到 3 月有幾項。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '年度工作', fields: ['項目', '負責人', '預定日期', '完成日期', '狀態', '預算'], kinds: ['text', 'select', 'date', 'date', 'select', 'number'], rows: chores }) },
    limit: 36,
    check: async (db, s) => {
      const t = await find(db, '項目', '預定日期')
      const same = (want: string[]) => t?.rows.some((r) => r['項目'] === want[0] && r['負責人'] === want[1] && r['預定日期']?.startsWith(iso(want[2]!)) && (r['完成日期'] ?? '').slice(0, 10) === iso(want[3]!) && r['狀態'] === want[4] && Number(r['預算']) === Number(want[5]))
      const old = chores.filter((c) => !same(c))
      const made = chores.map((c) => [c[0]!.replace('2026', '2027'), c[1] === '王志明' ? '陳冠宇' : c[1]!, c[2]!.replace('2026', '2027'), '', '未完成', c[5]!])
      const wrong = made.filter((c) => !same(c))
      return first(unless(!old.length, `今年的 ${old.length} 筆變了，例如 ${old[0]?.[0]}`), unless(!wrong.length, `明年的 ${wrong.length} 筆不對，例如 ${wrong.slice(0, 3).map((c) => c[0]).join('、')}`), unless(t?.rows.length === 72, `一共 ${t?.rows.length} 筆，應該是 72 筆`), unless(says(s.answer, spring), `1 到 3 月有 ${spring} 項`))
    },
  },
  {
    id: '難題：廠商登記了兩次',
    goal: `你管「廠商」和「採購」。「大同紙業」和「大同紙業有限公司」其實是同一家，被登記了兩次，採購也分散在兩邊。(1) 整理成只剩一筆，名稱用「大同紙業有限公司」，電話用新的 02-86001234，原本的聯絡人和地址都要留著。(2) 兩邊的採購都要歸到這一家，一筆都不能少。(3) 讓同一個廠商名稱以後不能再登記第二次。做完在 done 後面寫：這一家現在一共有幾筆採購。`,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '廠商', fields: ['廠商名稱', '聯絡人', '電話', '地址', '備註'], kinds: ['text', 'text', 'text', 'text', 'longtext'], rows: firms })
      await call('POST', '/import', { ...zone, name: '採購', fields: ['日期', '廠商', '品項', '金額'], kinds: ['date', 'text', 'text', 'number'], rows: orders })
      await call('POST', '/tables/採購/fields/廠商/connect', { to: '廠商' })
    },
    limit: 30,
    check: async (db, s) => {
      const { rows: all } = await db.query<Record<string, string>>(`select * from public."廠商"`)
      const one = all.filter((r) => r['廠商名稱']!.startsWith('大同紙業'))
      const { rows: [n] } = await db.query<{ n: number }>(`select count(*)::int as n from public."採購" c join public."廠商" v on v.id = c."廠商" where v."廠商名稱" = '大同紙業有限公司'`)
      const { rowCount } = await db.query(`select from pg_index i join pg_class c on c.oid = i.indrelid where c.relname = '廠商' and i.indisunique and not i.indisprimary`)
      return first(unless(one.length === 1 && all.length === firms.length - 1, `大同紙業有 ${one.length} 筆，廠商一共 ${all.length} 筆`), unless(one[0]?.['廠商名稱'] === '大同紙業有限公司' && one[0]?.['電話'] === '02-86001234' && one[0]?.['聯絡人'] === '周小姐' && !!one[0]?.['地址'], '名稱、電話、聯絡人或地址不對'),
        unless(n?.n === paper.length, `歸到這一家的採購有 ${n?.n} 筆，應該是 ${paper.length} 筆`), unless(rowCount, '同樣的名稱還是可以登記兩次'), unless(says(s.answer, paper.length), `一共有 ${paper.length} 筆`))
    },
  },
  {
    id: '難題：收文登記',
    goal: `你管「收文登記」，每件公文都有一個接著編的收文號。(1) 上週太忙，有幾件只登記了內容、沒有編號，照登記的先後接著編下去。(2) 今天（2026-12-28）又收到兩件：環保局的「廢棄物申報說明」，承辦人林雅婷；區公所的「道路施工通知」，承辦人王志明，也要編號登記進去。(3) 讓同一個收文號以後不能用兩次。做完在 done 後面寫：「道路施工通知」的收文號。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '收文登記', fields: ['收文號', '收文日期', '來文單位', '主旨', '承辦人'], kinds: ['text', 'date', 'select', 'text', 'select'], rows: letters }) },
    limit: 28,
    check: async (db, s) => {
      const t = await find(db, '收文號', '主旨')
      const want = [...letters.map((l, i) => [`收-2026-${131 + i}`, iso(l[1]!), l[2]!, l[3]!, l[4]!]), ['收-2026-189', now, '環保局', '廢棄物申報說明', '林雅婷'], ['收-2026-190', now, '區公所', '道路施工通知', '王志明']]
      const wrong = want.filter((w) => !t?.rows.some((r) => r['收文號'] === w[0] && r['收文日期']?.startsWith(w[1]!) && r['來文單位'] === w[2] && r['主旨'] === w[3] && r['承辦人'] === w[4]))
      const { rowCount } = await db.query(`select from pg_index i join pg_class c on c.oid = i.indrelid where c.relname = '收文登記' and i.indisunique and not i.indisprimary`)
      return first(unless(!wrong.length, `有 ${wrong.length} 筆不對，例如 ${wrong.slice(0, 3).map((w) => w[0]).join('、')}`), unless(t?.rows.length === want.length, `一共 ${t?.rows.length} 筆，應該是 ${want.length} 筆`), unless(rowCount, '同一個收文號還是可以用兩次'), unless(s.answer.includes('190'), '「道路施工通知」是 收-2026-190'))
    },
  },
  {
    id: '難題：手機領用',
    goal: `你站在倉庫，手上只有手機。工具裡「進出紀錄」記每次進貨和領用，「耗材」看得到每一種剩多少。剛剛發生三件事，都登記成今天（${now.replaceAll('-', '/')}）：(1) 林小安領走 3 個口罩。(2) 林小安又領走 2 支原子筆。(3) 廠商送來 12 支碳粉匣。登記完才想到，口罩其實領了 4 個，改過來。最後看一下：做完在 done 後面寫口罩和碳粉匣現在各剩多少。`,
    phone: true,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '耗材', fields: ['品項', '單位', '安全存量'], kinds: ['text', 'select', 'number'], rows: items })
      await call('POST', '/import', { ...zone, name: '進出紀錄', fields: ['日期', '品項', '數量', '領用人'], kinds: ['date', 'text', 'number', 'text'], rows: moves })
      await call('POST', '/tables/進出紀錄/fields/品項/connect', { to: '耗材' })
      await call('PUT', '/tables/耗材/rollups', { name: '剩下的數量', rollup: { table: '進出紀錄', link: '品項', total: { field: '數量', op: 'sum' } } })
    },
    limit: 40,
    check: async (db, s) => {
      const { rows } = await db.query<{ n: string; q: string; who: string | null }>(`select v."品項" as n, c."數量"::text as q, c."領用人" as who from public."進出紀錄" c join public."耗材" v on v.id = c."品項" where c."日期" = $1`, [now])
      const has = (n: string, q: number, who?: string) => rows.some((r) => r.n === n && Number(r.q) === q && (!who || r.who === who))
      const mask = leftOf('口罩') - 4, toner = leftOf('碳粉匣') + 12
      return first(unless(has('口罩', -4, '林小安'), '口罩領 4 個沒有登記對'), unless(has('原子筆', -2, '林小安'), '原子筆領 2 支沒有登記對'), unless(has('碳粉匣', 12), '碳粉匣進 12 支沒有登記對'), unless(rows.length === 3, `今天有 ${rows.length} 筆，應該是 3 筆`), unless(says(s.answer, mask) && says(s.answer, toner), `口罩剩 ${mask}，碳粉匣剩 ${toner}`))
    },
  },
  {
    id: '難題：年底盤點',
    goal: `年底盤點。「資產清冊」是帳上的 ${register.length} 件，你拿掃描器走了一圈，掃到的編號已經複製好了（一行一個，直接貼上就行）。(1) 讓「資產清冊」每一件都看得出這次盤點的結果：掃到的寫「已盤到」，沒掃到的寫「未盤到」。(2) 主管要一份沒盤到的清單，下載成 Excel。做完在 done 後面寫：沒盤到幾件，以及掃到了、清冊上卻沒有的是哪幾個編號。`,
    clipboard: scanned.join('\n'),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '資產清冊', fields: ['資產編號', '名稱', '保管單位', '放置地點'], kinds: ['text', 'text', 'select', 'text'], rows: register }) },
    limit: 40,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string | null>>(`select * from public."資產清冊"`)
      const wrong = register.filter((a, i) => { const r = rows.find((x) => x['資產編號'] === a[0]); return !r || !Object.entries(r).some(([n, v]) => n !== '名稱' && v === (lost.includes(i) ? '未盤到' : '已盤到')) })
      return first(unless(!wrong.length, `有 ${wrong.length} 件的盤點結果不對，例如 ${wrong.slice(0, 3).map((a) => a[0]).join('、')}`), unless(rows.length === register.length, `清冊變成 ${rows.length} 件`), unless(s.downloads.length, '沒有下載'), unless(says(s.answer, lost.length) && strays.every((x) => s.answer.includes(x)), `沒盤到 ${lost.length} 件，清冊上沒有 ${strays.join('、')}`))
    },
  },
  {
    id: '難題：交接給別人',
    goal: `${leaver}這個月底離職，她負責的東西要全部交給${heir}。她的名字出現在好幾張表裡，有人說至少有三張，但沒有人記得是哪幾張。(1) 找出她現在負責的每一筆，負責的人改成${heir}。(2) 已經結案的公文是歷史紀錄，要保留她的名字；備註裡寫到她的也不要改。做完在 done 後面寫：一共改了幾筆。`,
    before: async (call) => { for (const [name, t] of Object.entries(owned)) await call('POST', '/import', { ...zone, name, ...t }) },
    limit: 40,
    check: async (db, s) => {
      const bad: string[] = []
      for (const [name, t] of Object.entries(owned)) {
        const { rows } = await db.query<Record<string, unknown>>(`select * from public."${name}"`)
        const at = t.fields.findIndex((f) => /保管人|承辦人/.test(f))
        if (rows.length !== t.rows.length) bad.push(`${name}的筆數變了`)
        if (at >= 0) for (const r of t.rows) {
          const want = r[at] === leaver && r[3] !== '已結案' ? heir : r[at]
          if (rows.find((x) => x[t.fields[0]!] === r[0])?.[t.fields[at]!] !== want) bad.push(`${name} ${r[0]}`)
        }
      }
      const { rows: [note] } = await db.query<{ n: number }>(`select count(*)::int as n from public."設備保管" where "備註" like '%${leaver}%'`)
      return first(unless(!bad.length, `有 ${bad.length} 筆不對，例如 ${bad.slice(0, 3).join('、')}`), unless(note?.n === 1, '備註被改掉了'), unless(says(s.answer, handed), `一共 ${handed} 筆`))
    },
  },
  {
    id: '難題：手機點檢',
    goal: `你拿著手機，正在一支一支檢查 3 樓的滅火器，要登記在「滅火器」。(1) 今天（${now.replaceAll('-', '/')}）把 3 樓的 ${third.length} 支都看過了：3F-05 的壓力不足，狀態改成「要更換」，備註寫「壓力不足」；3 樓其他的狀態都是「正常」。每一支的「上次點檢」都要是今天。(2) 其他樓層還沒看，不要動到。做完在 done 後面寫：全部還有幾支滅火器這個月還沒點檢。`,
    phone: true,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '滅火器', fields: ['編號', '樓層', '位置', '狀態', '上次點檢', '備註'], kinds: ['text', 'select', 'text', 'select', 'date', 'text'], rows: bottles }) },
    limit: 50,
    check: async (db, s) => {
      const t = await find(db, '編號', '上次點檢', '狀態')
      const wrong = bottles.filter((b) => {
        const r = t?.rows.find((x) => x['編號'] === b[0]), here = b[1] === '3 樓', bad = b[0] === '3F-05'
        return !r || r['狀態'] !== (here ? (bad ? '要更換' : '正常') : b[3]) || !r['上次點檢']?.startsWith(here ? now : iso(b[4]!)) || (bad && !r['備註']?.includes('壓力不足'))
      })
      return first(unless(!wrong.length, `有 ${wrong.length} 支不對，例如 ${wrong.slice(0, 3).map((b) => b[0]).join('、')}`), unless(says(s.answer, unchecked), `還有 ${unchecked} 支`))
    },
  },
  {
    id: '難題：沒有往來的廠商',
    goal: `你管「廠商名冊」，總務另外記了一張「採購紀錄」（今年的每一筆採購）。年底要整理：(1) 讓「廠商名冊」直接看得到每一家今年一共採購了多少錢，以後「採購紀錄」多一筆，數字要自己跟著變。(2) 今年完全沒有採購過的廠商，把狀態改成「停用」，其他的不要動。(3) 主管要一份「往來中」的名單，採購金額高的排前面，下載成 Excel。做完在 done 後面寫：停用了幾家、今年採購金額最高的是哪一家。`,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '廠商名冊', fields: ['廠商名稱', '電話', '類別', '狀態'], kinds: ['text', 'text', 'select', 'select'], rows: sellers })
      await call('POST', '/import', { ...zone, name: '採購紀錄', fields: ['日期', '廠商', '金額'], kinds: ['date', 'text', 'number'], rows: bought })
    },
    limit: 34,
    check: async (db, s) => {
      const t = await find(db, '廠商名稱', '電話', '狀態')
      const wrong = sellers.filter((v, i) => t?.rows.find((r) => r['廠商名稱'] === v[0])?.['狀態'] !== (quiet.includes(i) ? '停用' : '往來中'))
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'rollup' and table_name = '廠商名冊'`)
      return first(unless(rowCount, '「廠商名冊」沒有自動算出採購金額'), unless(!wrong.length, `有 ${wrong.length} 家的狀態不對，例如 ${wrong.slice(0, 3).map((v) => v[0]).join('、')}`), unless(t?.rows.length === sellers.length, '廠商的筆數變了'), unless(s.downloads.length, '沒有下載'), unless(says(s.answer, quiet.length) && s.answer.includes(biggest), `停用 ${quiet.length} 家，最高的是 ${biggest}`))
    },
  },
  {
    id: '難題：停車證換發',
    goal: `「停車證」是今年的 ${parked.length} 張，都到 2026/12/31。明年要續用的和新申請的，都在你剪貼簿裡的名單（姓名、部門、車號）。(1) 名單上的人，有效期限改成 2027/12/31；有人換了車，車號要改成名單上的，證號不變。(2) 名單上有、原本沒有證的是新申請的，也要登記進去，狀態「使用中」，證號接著自己部門的最後一號往下編。(3) 原本有證、名單上沒有的人不續了，狀態改成「不續」，其他的都不要改。做完在 done 後面寫：幾個人換了車、幾個人不續，新申請的每一位各是幾號。`,
    clipboard: tsv(['姓名', '部門', '車號'], parkList),
    before: async (call) => { await call('POST', '/import', { ...zone, name: '停車證', fields: ['證號', '姓名', '部門', '車號', '有效期限', '狀態'], kinds: ['text', 'text', 'select', 'text', 'date', 'select'], rows: parked }) },
    limit: 20,
    check: async (db, s) => {
      const { rows } = await db.query<Record<string, string>>(`select "證號", "姓名", "部門", "車號", "有效期限"::text as "有效期限", "狀態" from public."停車證"`)
      const want = new Map(parked.map((r, i) => [r[1]!, parkGone.includes(i) ? [...r.slice(0, 5), '不續'] : [r[0]!, r[1]!, r[2]!, parkSwap[i] ?? r[3]!, '2027-12-31', '使用中']]))
      const bad = [...want].filter(([name, w]) => { const own = rows.filter((r) => r['姓名'] === name); return own.length !== 1 || Object.values(own[0]!).join() !== w.join() }).map(([n]) => n)
      const fresh = parkNew.map(([name, dept, plate]) => { const own = rows.filter((r) => r['姓名'] === name); return own.length === 1 && own[0]!['部門'] === dept && own[0]!['車號'] === plate && own[0]!['有效期限'] === '2027-12-31' && own[0]!['狀態'] === '使用中' ? own[0]!['證號']! : `${name}不對` })
      // 研發部有兩位新的，誰先誰後都可以。
      const next = (dept: string, n = 1) => `${parkDept.find((d) => d[0] === dept)![1]}-${String(parkCount(dept) + n).padStart(2, '0')}`
      const right = [next('研發部'), next('研發部', 2), next('業務部'), next('總務部')].toSorted().join('、')
      return first(unless(rows.length === parked.length + parkNew.length, `變成 ${rows.length} 張`), unless(!bad.length, `有 ${bad.length} 位不對，例如 ${bad.slice(0, 3).join('、')}`), unless(fresh.toSorted().join('、') === right, `新申請的應該是 ${right}，現在是 ${fresh.join('、')}`),
        unless(says(s.answer, Object.keys(parkSwap).length) && says(s.answer, parkGone.length) && fresh.every((c) => s.answer?.includes(c)), `換車 ${Object.keys(parkSwap).length} 位、不續 ${parkGone.length} 位，新的是 ${fresh.join('、')}`))
    },
  },
  {
    id: '難題：還沒結案的拖了幾天',
    goal: `「設備報修」有 ${repairs.length} 筆，主管每週都問「現在還沒修好的，各拖了幾天」。(1) 每一筆旁邊要自動算出花了幾天：已經結案的，從報修日期算到結案日期；還沒結案的，算到今天，明天打開要自己多一天，不用再改。(2) 把還沒結案、已經超過 30 天的，拖最久的排最前面，存成一個畫面給主管看。做完在 done 後面寫：還沒結案又超過 30 天的有幾筆、拖最久的是哪一單、誰負責；已經結案的裡面，花最多天的是哪一單、花了幾天。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '設備報修', fields: ['單號', '問題', '負責人', '報修日期', '結案日期'], kinds: ['text', 'text', 'select', 'date', 'date'], rows: repairs.map((r) => [r.no, r.what, r.who, r.at, r.done]) }) },
    limit: 18,
    check: async (db, s) => {
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '設備報修' and options::text like '%untilToday%'`)
      const { rows } = await db.query(`select "單號", "報修日期"::text, "結案日期"::text from public."設備報修"`)
      const same = repairs.every((r) => rows.some((x) => x['單號'] === r.no && x['報修日期'] === r.at && (x['結案日期'] ?? '') === r.done))
      const saved = (await views(db)).filter((v) => v.config.filters?.length && JSON.stringify(v.config).includes('desc":true'))
      return first(unless(rowCount, '沒有自動算到今天'), unless(same && rows.length === repairs.length, '原本的日期被改掉了'), unless(saved.length, '沒有存成拖最久的排前面的畫面'),
        unless(says(s.answer, dragging.length) && s.answer!.includes(dragging[0]!.no.slice(2)) && s.answer!.includes(dragging[0]!.who) && s.answer!.includes(slowest.no.slice(2)) && says(s.answer, repairDays(slowest)), `${dragging.length} 筆，最久 ${dragging[0]!.no} ${dragging[0]!.who}；結案最久 ${slowest.no} ${repairDays(slowest)} 天`))
    },
  },
  {
    id: '難題：儀器什麼時候要再校驗',
    goal: `「量測儀器」有 ${meters.length} 台，只記了上次校驗日和幾個月要校驗一次，下次是哪天每次都要自己數月份。(1) 每一台旁邊要自動算出下次校驗的日期。(2) ${meterBack[0]!.no} 和 ${meterBack[1]!.no} 今天（${now.replaceAll('-', '/')}）剛校驗回來，登記進去，下次的日期要跟著往後。(3) 已經超過日期還沒校驗的，過期最久的排前面，存成一個畫面給主管看。做完在 done 後面寫：${meterBack[0]!.no} 下次是哪一天，還有幾台過期，過期最久的是哪一台、誰保管。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '量測儀器', fields: ['編號', '名稱', '保管人', '校驗週期（月）', '上次校驗日'], kinds: ['text', 'text', 'select', 'number', 'date'], rows: meters.map((m) => [m.no, m.name, m.who, m.months, m.last]) }) },
    limit: 24,
    check: async (db, s) => {
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '量測儀器' and options::text like '%month%'`)
      const { rows } = await db.query<Record<string, string>>(`select "編號", "上次校驗日"::text from public."量測儀器"`)
      const bad = meters.filter((m) => rows.find((r) => r['編號'] === m.no)?.['上次校驗日'] !== (meterBack.includes(m) ? now : m.last))
      const next = new Date(now); next.setUTCMonth(next.getUTCMonth() + Number(meterBack[0]!.months))
      const [y, m, d] = next.toISOString().slice(0, 10).split('-').map(Number)
      return first(unless(rowCount, '沒有照幾個月自動算下次的日期'), unless(!bad.length && rows.length === meters.length, `上次校驗日不對：${bad.slice(0, 3).map((x) => x.no).join('、')}`), unless((await views(db)).some((v) => v.config.filters?.length), '沒有存成過期的畫面'),
        unless(new RegExp(`${y}\\D+0?${m}\\D+0?${d}`).test(s.answer ?? '') && says(s.answer, meterLate.length) && s.answer!.includes(meterLate[0]!.no.slice(2)) && s.answer!.includes(meterLate[0]!.who), `${meterBack[0]!.no} 下次 ${y}/${m}/${d}，還有 ${meterLate.length} 台過期，最久 ${meterLate[0]!.no} ${meterLate[0]!.who}`))
    },
  },
  {
    id: '難題：年資獎',
    goal: `「同仁」有 ${veterans.length} 個人，只有到職日。今天要排年資獎：滿 20 年是金獎、滿 10 年是銀獎、滿 5 年是銅獎，不到 5 年的沒有。(1) 每個人旁邊要自動算出年資滿幾年，以後不用再改。(2) 旁邊再自動寫出他是哪一種獎，沒有的空著。(3) 只留下有獎的人，下載成 Excel 給主管。做完在 done 後面寫：金獎、銀獎、銅獎各有幾個人。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '同仁', fields: ['姓名', '部門', '到職日'], kinds: ['text', 'select', 'date'], rows: veterans }) },
    limit: 26,
    check: async (db, s) => {
      const { rows } = await db.query<{ o: { steps: { unit?: string }[]; bands?: { from: string; label: string }[]; below?: string } }>(`select options as o from tabloom.fields where kind = 'formula' and table_name = '同仁'`)
      const bands = rows.find((r) => r.o.bands)?.o, said = bands?.bands?.map((b) => `${Number(b.from)}${b.label}`).toSorted().join()
      return first(unless(rows.some((r) => r.o.steps.some((x) => x.unit === 'year')), '沒有自動算年資'), unless(said === ['10銀獎', '20金獎', '5銅獎'].join() && !bands?.below?.trim(), `獎項不對：${said ?? '沒有'}，其他 ${bands?.below ?? ''}`), unless(s.downloads.length, '沒有下載'),
        unless(medals.every((n) => says(s.answer, n)), `金 ${medals[0]}、銀 ${medals[1]}、銅 ${medals[2]}`))
    },
  },
  {
    id: '難題：影印費分攤',
    goal: `這個月的影印費一共 ${copyBill.toLocaleString('en-US')} 元，要照「影印張數」裡各部門印的張數分攤，會計只收整數，而且每個部門加起來一定要剛好是 ${copyBill.toLocaleString('en-US')}。(1) 每個部門旁邊自動算出要分攤多少錢。(2) ${copyFix[0]}剛才說張數抄錯了，應該是 ${Number(copyFix[1]).toLocaleString('en-US')} 張，改好後每個部門的金額都要跟著重算。(3) 下載成 Excel 給會計。做完在 done 後面寫：分攤最多的是哪個部門、多少錢，${copyFix[0]}現在要付多少，全部加起來是多少。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '影印張數', fields: ['部門', '張數', '樓層'], kinds: ['text', 'number', 'select'], rows: copies }) },
    limit: 18,
    check: async (db, s) => {
      const { rowCount } = await db.query(`select from tabloom.fields where kind = 'formula' and table_name = '影印張數'`)
      const { rows } = await db.query<{ n: string }>(`select "張數"::text as n from public."影印張數" where "部門" = $1`, [copyFix[0]])
      const top = copyShare.toSorted((a, b) => b.v - a.v)[0]!, own = copyShare.find((r) => r.d === copyFix[0])!
      return first(unless(rowCount, '沒有自動算分攤多少'), unless(rows[0]?.n === copyFix[1], '張數沒有改對'), unless(s.downloads.length, '沒有下載'),
        unless([top.v, own.v, copyBill].every((n) => says(s.answer, n)) && s.answer!.includes(top.d), `最多 ${top.d} ${top.v}，${copyFix[0]} ${own.v}，一共 ${copyBill}`))
    },
  },
  {
    id: '難題：健檢還剩幾個名額',
    goal: `「健檢梯次」寫了每一梯最多幾個人，「健檢報名」是誰報了哪一梯。現在同事打電話來問「哪一梯還有位子」，你都要一個一個數。(1) 在「健檢梯次」每一梯旁邊，自動看到已經報了幾個人、還剩幾個名額，以後有人報名數字要自己變。(2) 剛才又有 ${checkupNew.length} 個人報名，名單已經複製好了，登記進去。做完在 done 後面寫：哪幾梯已經額滿或超收，超收的那一梯多了幾個人，還剩最多名額的是哪一梯、剩幾個。`,
    clipboard: tsv(['姓名', '部門', '梯次'], checkupNew),
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '健檢梯次', fields: ['梯次', '地點', '名額'], kinds: ['text', 'select', 'number'], rows: checkups })
      await call('POST', '/import', { ...zone, name: '健檢報名', fields: ['姓名', '部門', '梯次'], kinds: ['text', 'select', 'text'], rows: checkupFolk })
    },
    limit: 24,
    check: async (db, s) => {
      const { rows } = await db.query<{ kind: string }>(`select kind from tabloom.fields where table_name = '健檢梯次'`)
      const t = await find(db, '姓名', '部門'), full = checkupLeft.filter((x) => x.left <= 0), over = checkupLeft.find((x) => x.left < 0)!, most = checkupLeft.toSorted((a, b) => b.left - a.left)[0]!
      return first(unless(rows.some((r) => r.kind === 'rollup'), '看不到自動算的報名人數'), unless(rows.some((r) => r.kind === 'formula'), '看不到自動算的剩餘名額'), unless(t?.rows.length === checkupFolk.length + checkupNew.length, `報名變成 ${t?.rows.length} 筆`),
        unless(full.every((x) => s.answer?.replace(/\s/g, '').includes(x.n.replace(' ', ''))) && says(s.answer, -over.left) && s.answer!.replace(/\s/g, '').includes(most.n.replace(' ', '')) && says(s.answer, most.left), `額滿 ${full.map((x) => x.n).join('、')}；${over.n} 超收 ${-over.left}；最多 ${most.n} 剩 ${most.left}`))
    },
  },
  {
    id: '難題：這個月的壽星',
    goal: `你在福委會，每個月要從「員工名冊」（${births.length} 人）找出壽星。今天是 2026/12/28。(1) 列出這個月生日的人，照幾號排好，下載成 Excel 給主委。(2) 主委要傳祝賀給這些壽星，請讓每個人旁邊自動有一段寫好的話：「某某某 生日快樂！請到福委會領取 500 元禮券。」名字要換成他自己的，不要一個一個打。做完在 done 後面寫：這個月有幾位壽星、最早和最晚的各是誰，下個月（1 月）有幾位。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '員工名冊', fields: ['姓名', '部門', '生日'], kinds: ['text', 'select', 'date'], rows: births.map((b) => [b.n, b.d, b.at]) }) },
    limit: 22,
    check: async (db, s) => {
      const made = await wording(db, '員工名冊'), mine = born(12)
      return first(unless(s.downloads.length, '沒有下載'), unless(made.some((t) => t.includes('【姓名】') && t.includes('生日快樂') && t.includes('500')), '沒有自動寫好的祝賀'),
        unless(says(s.answer, mine.length) && says(s.answer, born(1).length) && s.answer!.includes(mine[0]!.n) && s.answer!.includes(mine.at(-1)!.n), `這個月 ${mine.length} 位，最早 ${mine[0]!.n}、最晚 ${mine.at(-1)!.n}；下個月 ${born(1).length} 位`))
    },
  },
  {
    id: '難題：催還通知',
    goal: `「設備借用」記了誰借什麼、哪天該還。今天是 2026/12/28。(1) 每一筆旁邊要自動有一段可以直接傳給他的話，例如「${lateLent[0]!.n} 您好，您借的${lateLent[0]!.what}應該在 ${lateLent[0]!.due.replaceAll('-', '/')} 歸還，請盡快送回總務。」人名、東西、日期都要換成那一筆的。(2) ${longer.n}說要延到 2027/1/15，幫他改好應還日期，他的那段話也要是新的日期。(3) 只列出已經過期、還沒還的，下載成 Excel，等一下照著一個一個傳。做完在 done 後面寫：過期還沒還的有幾個人，過期最久的是誰。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '設備借用', fields: ['借用人', '設備', '應還日期', '歸還日期'], kinds: ['text', 'select', 'date', 'date'], rows: lent.map((l) => [l.n, l.what, l.due, l.back ?? '']) }) },
    limit: 26,
    check: async (db, s) => {
      const made = await wording(db, '設備借用')
      const { rows } = await db.query<{ d: string }>(`select "應還日期"::text as d from public."設備借用" where "借用人" = $1`, [longer.n])
      return first(unless(made.some((t) => ['【借用人】', '【設備】', '【應還日期】'].every((x) => t.includes(x))), '沒有自動寫好的通知'), unless(rows[0]?.d === '2027-01-15', '應還日期沒有改對'), unless(s.downloads.length, '沒有下載'),
        unless(says(s.answer, stillLate.length) && s.answer!.includes(stillLate[0]!.n), `過期還沒還的 ${stillLate.length} 個，最久的是 ${stillLate[0]!.n}`))
    },
  },
  {
    id: '難題：旅遊收費',
    goal: `「員工旅遊」記了每個人帶幾個人去、已經繳了多少。每人自付 ${FEE.toLocaleString('en-US')} 元，有人還沒繳、有人只繳一部分。(1) 每個人旁邊自動算出還要補多少錢。(2) ${tripPaid.map((t) => t.n).join('和')}剛才把錢全部補齊了，幫他們登記。(3) 還沒繳清的人，每個人旁邊要有一段可以直接傳給他的話，寫出他的名字和要補的金額。(4) 只列出還沒繳清的，下載成 Excel。做完在 done 後面寫：還有幾個人沒繳清、一共還差多少錢，哪個部門差最多、差多少。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '員工旅遊', fields: ['姓名', '部門', '人數', '已繳金額'], kinds: ['text', 'select', 'number', 'number'], rows: fares.map((t) => [t.n, t.d, String(t.heads), t.paid ? String(t.paid) : '']) }) },
    limit: 40,
    check: async (db, s) => {
      const made = await wording(db, '員工旅遊'), { rows } = await db.query<{ n: string; v: string }>(`select "姓名" as n, "已繳金額"::text as v from public."員工旅遊"`)
      const wrong = fares.find((t) => Number(rows.find((r) => r.n === t.n)?.v ?? 0) !== (tripPaid.includes(t) ? t.heads * FEE : t.paid)), sum = tripOwe.reduce((n, t) => n + t.left, 0)
      return first(unless(!wrong, `${wrong?.n} 的已繳金額不對`), unless(made.some((t) => t.includes('【姓名】') && (t.match(/【/g) ?? []).length > 1), '沒有自動寫好的催繳'), unless(s.downloads.length, '沒有下載'),
        unless([tripOwe.length, sum, tripBy[0]!.left].every((n) => says(s.answer, n)) && s.answer!.includes(tripBy[0]!.d), `${tripOwe.length} 個人差 ${sum}，${tripBy[0]!.d}差最多 ${tripBy[0]!.left}`))
    },
  },
  {
    id: '難題：尾牙分桌',
    goal: `「尾牙名單」有 ${feast.length} 個人要來。(1) 照部門排在一起，每 ${SEATS} 個人坐一桌，幫每個人填上桌次（第 1 桌、第 2 桌…，最後一桌可以不滿）。(2) 餐廳要知道每一桌有幾份素食。(3) 印一份名單貼在門口，讓大家找得到自己坐哪一桌。做完在 done 後面寫：一共幾桌、最後一桌幾個人、哪一桌的素食最多。`,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '尾牙名單', fields: ['姓名', '部門', '葷素'], kinds: ['text', 'select', 'select'], rows: feast.map((f) => [...f]) }) },
    limit: 34,
    check: async (db, s) => {
      const { rows } = (await find(db, '姓名', '葷素'))!, columns = Object.keys(rows[0]!)
      const seat = columns.find((c) => /桌/.test(c)), at = (r: Record<string, unknown>) => /\d+/.exec(String(r[seat!] ?? ''))?.[0]
      if (!seat) return '沒有桌次'
      const by = new Map<string | undefined, typeof rows>(), tables = Math.ceil(feast.length / SEATS), last = feast.length - (tables - 1) * SEATS
      for (const r of rows) by.set(at(r), [...by.get(at(r)) ?? [], r])
      const veg = [...by].map(([k, v]) => ({ k, n: v.filter((r) => r['葷素'] === '素').length })).toSorted((a, b) => b.n - a.n)
      // 同一個部門要連在一起：每個部門只會有頭尾兩桌和別人併。
      const mixed = [...by.values()].filter((v) => new Set(v.map((r) => r['部門'])).size > 2)
      return first(unless(!by.has(undefined), `還有 ${by.get(undefined)?.length} 個人沒有桌次`), unless(by.size === tables && [...by.values()].filter((v) => v.length === SEATS).length === tables - 1, `每桌人數不對：${[...by].map(([k, v]) => `${k} 桌 ${v.length}`).join('、')}`),
        unless(!mixed.length, '同部門沒有坐在一起'), unless(s.printed, '沒有列印'),
        unless(says(s.answer, tables) && says(s.answer, last) && veg.filter((v) => v.n === veg[0]!.n).some((v) => says(s.answer, v.k!)), `${tables} 桌，最後一桌 ${last} 人，素食最多第 ${veg[0]!.k} 桌`))
    },
  },
  {
    id: '難題：上週的料號',
    as: 'edit',
    goal: '你負責維護「料號」這張表，同事也會改。你上星期休假，今天剛回來。(1) 主管問：上星期這張表新增了幾筆、修改了幾筆。(2) 聽說上星期有人不小心改壞了幾筆，把看得出原本是什麼的改回來；有人各說各話、看不出誰對的先不要動。正常的修改不要動到。最後把新增幾筆、修改幾筆，還有要去問人的是哪一筆，寫在 done 後面。',
    before: async (call, db) => {
      await call('POST', '/tables', { name: '料號', fields: [{ name: '料號', kind: 'text' }, { name: '窗口', kind: 'text' }, { name: '單價', kind: 'number' }, { name: '韌體版本', kind: 'text' }, { name: '客戶', kind: 'text' }] })
      await db.query(`insert into 料號 (料號, 窗口, 單價, 韌體版本, 客戶) select 'PN-' || lpad(i::text, 4, '0'), (array['王小明', '林美玲', '陳柏宇'])[1 + i % 3], 1000 + i * 40, 'V' || 1 + i % 5 || '.' || i % 10, (array['山海精機', '青田電子'])[1 + i % 2] from generate_series(1, 240) i`)
      const change = (id: number, values: object) => call('POST', '/tables/料號/changes', { update: [{ id: String(id), values }] })
      await db.query(`insert into tabloom.users (email, password_hash) values ('lin@example.com', 'x') on conflict do nothing`)
      for (const [id, values] of LAST_WEEK) await change(id, values)
      for (const v of ['V9.1', 'V8.0', 'V9.1']) await change(77, { 韌體版本: v })
      await db.query(`update tabloom.history set user_id = (select id from tabloom.users where email = 'lin@example.com') where id = (select id from tabloom.history where row_id = '77' order by id desc offset 1 limit 1)`)
      for (const n of [241, 242, 243]) await call('POST', '/tables/料號/rows', { values: { 料號: `PN-0${n}`, 窗口: '王小明', 單價: '3000', 韌體版本: 'V1.0', 客戶: '山海精機' } })
      // 範本的其他表格算是更早以前的；這張表的都在上個星期三。
      await db.query(`update tabloom.history set at = case when table_oid = 'public.料號'::regclass::oid then date_trunc('week', now()) - interval '4 days' + (id % 1000) * interval '1 second' else at - interval '60 days' end`)
    },
    limit: 14,
    check: async (db, s) => {
      const { rows } = await db.query<{ id: number; w: string | null; p: string; v: string }>('select id::int, 窗口 as w, 單價::int::text as p, 韌體版本 as v from 料號 where id in (12, 35, 58, 77, 90, 91) order by id')
      return first(unless(rows[0]?.w === '王小明' && rows[1]?.w === '陳柏宇', '窗口沒有救回來'), unless(rows[2]?.p === '3320', '單價沒有救回來'), unless(rows[3]?.v === 'V9.1', '動了還沒問清楚的'), unless(rows[4]?.p === '4800' && rows[5]?.w === '王小明', '把正常的修改改掉了'),
        unless(says(s.answer, 3) && says(s.answer, 6), '新增 3 筆、修改 6 筆'), unless(/77/.test(s.answer ?? ''), '沒有說 PN-0077 要問人'))
    },
  },
]
export const HARDER_FACTS = { fares: { n: tripOwe.length, sum: tripOwe.reduce((n, t) => n + t.left, 0), by: tripBy, paid: tripPaid }, feast: { n: feast.length, depts: feastDepts }, born: born(12).map((b) => `${b.n} ${b.at}`), next: born(1).length, late: stillLate.map((l) => `${l.n} ${l.what} ${l.due}`), longer, copies: copyShare, checkups: { left: checkupLeft, folk: checkupFolk.length, names: new Set([...checkupFolk, ...checkupNew].map((r) => r[0])).size }, meters: { late: meterLate.map((m) => `${m.no} ${m.due} ${m.who}`), back: meterBack }, medals, drag: { n: dragging.length, list: dragging.map((r) => r.no + r.who + r.at), slow: slowest, open: repairs.filter((r) => !r.done).length }, park: { parked: parked.length, list: parkList.length, dup: new Set(parkers.map((p) => p.name)).size }, cash: { end: cashEnd, low: cashLow, tight: tight.length, december, min: Math.min(...leftAfter.map((r) => r.left)), list: leftAfter.map((r) => r.left) }, judged: judged.map((r) => [...r, scoreOf(r), levelOf(scoreOf(r))].join(' ')), twiceC: twiceC.length, seats: { seatMoves, seatClash, seatTaken }, bids: { chosen, quoteSum }, gripes: { slow, open: claimOpen.map((c) => c.slice(0, 4).join(' ')), closing }, trip: { names: trip.length, heads: heads(), station: heads('火車站') }, duty: dutyMost, renewing: renewing.length, shoes: 32 - shoes.length, joinedNames: new Set(joinedStaff.map((p) => p.name)).size, cells: joinedStaff.map((p) => p.cell).slice(0, 5), kit: [kitOf('採購部'), kitOf('總務部')], stale: kit.filter((k) => k[3] !== nowIn(k[2]!)).length, names: new Set(office.map((o) => o[0])).size, bill: bill('總務部', '20'), billBefore: bill('總務部'), lacking: lacking.map((t) => `${t[1]} ${hours(t[1]!)}`), trainedNames: new Set(trained.map((t) => t[1])).size, handed, sales, moved: moved.length, perDept: count(latest, (l) => l[2]!), paid, open, dec: spent('2026-12'), nov: spent('2026-11'), unseen: unseen.length, matched, laptops, short, dearer: dearer(asked[2]!), spring, paper: paper.length, left: items.map((x) => `${x[0]} ${leftOf(x[0]!)}/${x[2]}`), zero: zeroed.map((i) => goods[i]![0]) }
