import type { Task } from './tasks.ts'
import { day, find, first, says, tsv, unless, views } from './scenarios.ts'

// 資料又多又雜，從空白開始做出要交給主管的月報；目標只寫主管要什麼，不寫按哪裡。資料都是編的。

const PLACES = ['三樓', '一樓', '倉庫', '頂樓'], KINDS = ['冷氣', '影印機', '門禁', '飲水機', '燈具'], VENDORS = ['永昌五金', '宏遠電料', '佳美清潔', '快印影像']
// 兩年、900 件；日期、金額、地點的寫法每個人都不一樣。
const jobs = Array.from({ length: 900 }, (_, i) => {
  const year = i < 420 ? 2025 : 2026, m = 1 + (i * 7) % 12, d = 1 + (i * 11) % 27
  const open = year === 2026 && m >= 11 && Math.floor(i / 12) % 4 === 1
  return { no: `R${String(i + 1).padStart(4, '0')}`, year, m, d, open, place: PLACES[(i * 3 + Math.floor(i / 7)) % 4]!, kind: KINDS[i % 5]!, vendor: VENDORS[(i + Math.floor(i / 9)) % 4]!, cost: open ? null : 600 + (i * 1370) % 7400 }
})
const lines = jobs.map((j, i) => [
  j.no,
  i % 6 === 2 ? `${j.year}-${String(j.m).padStart(2, '0')}-${String(j.d).padStart(2, '0')}` : i % 6 === 4 ? `${j.year}/${j.m}/${j.d}` : day(j.m, j.d, j.year),
  j.place === '三樓' && i % 3 === 0 ? '3樓' : j.place, `${j.kind}${['不會動', '有異音', '要換零件'][i % 3]}`, j.kind, i % 11 === 5 ? `${j.vendor} ` : j.vendor,
  j.cost === null ? '' : i % 5 === 3 ? `NT$${j.cost.toLocaleString('en-US')}` : i % 5 === 1 ? j.cost.toLocaleString('en-US') : String(j.cost), j.open ? '處理中' : '完成',
])
// 不小心貼了兩次的幾列，中間還夾著空白列。
const twice = [131, 507, 746, 888]
const sheet = lines.flatMap((l, i) => [l, ...(twice.includes(i) ? [l] : []), ...(i % 250 === 249 ? [l.map(() => '')] : [])])
const sum = (is: (j: (typeof jobs)[number]) => boolean) => jobs.filter(is).reduce((s, j) => s + (j.cost ?? 0), 0)
const now = sum((j) => j.year === 2026 && j.m === 12), before = sum((j) => j.year === 2025 && j.m === 12)
const byPlace = PLACES.map((p) => [p, sum((j) => j.year === 2026 && j.place === p)] as const).sort((a, b) => b[1] - a[1])
const open = jobs.filter((j) => j.open).length
export const MESSY_FACTS = { now, before, byPlace, open, rows: jobs.length }

export const MESSY: Task[] = [{
  id: '難題：從雜亂資料做月報',
  goal: `大樓的報修單以前大家各記各的，剛剛全部複製好了（兩年份，大約 900 件）。寫法很亂：「3樓」和「三樓」是同一個地方，還有幾張單不小心貼了兩次（單號一樣）。主管要你每個月交一頁「維修月報」，今天先交 12 月的，他想看：(1) 這個月花了多少，跟去年 12 月比是多還是少；(2) 今年每個月、每個地點各花多少，要看得到數字；(3) 還沒修好的有哪些。印出來給他，下個月打開就要是新的數字，不用重做。做完在 done 後面寫下：今年 12 月花多少、去年 12 月花多少、今年哪個地點花最多和花了多少、還有幾件沒修好。`,
  clipboard: tsv(['單號', '報修日期', '地點', '狀況', '類別', '廠商', '費用', '狀態'], sheet),
  limit: 60,
  check: async (db, s) => {
    const t = await find(db, '單號', '報修日期', '地點', '費用')
    return first(unless(t, '沒有搬進來'), unless(t?.rows.length === jobs.length, `有 ${t?.rows.length} 筆，應該是 ${jobs.length} 筆`), unless(!t?.rows.some((r) => r['地點'] === '3樓'), '「3樓」和「三樓」還是分開的'),
      unless((await views(db)).some((v) => v.kind === 'overview'), '沒有存成一頁'), unless(s.printed.length, '沒有印出來'),
      unless(says(s.answer, now), `今年 12 月是 ${now}`), unless(says(s.answer, before), `去年 12 月是 ${before}`),
      unless(s.answer.includes(byPlace[0]![0]) && says(s.answer, byPlace[0]![1]), `今年花最多的是${byPlace[0]![0]}，${byPlace[0]![1]}`), unless(says(s.answer, open), `還有 ${open} 件沒修好`))
  },
}]
