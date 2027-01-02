// 另一種亂法：料號寫法不同、金額與日期都是文字、有民國年、夾著小計與合計的列、單位混用。
// 題目由沒看過程式的人出，放在 messy-c.json；標準答案用 SQL 算。
import { dice, openSite, pad } from './bank.ts'

export async function openSheets(url: string) {
  const { pool, table, add, text, number, keyFor, join } = await openSite(url), roll = dice(55117)
  const pick = <T>(list: T[]) => list[roll(list.length)]!
  // 每一組是同一個料；AB-100 和 AB-1000 是兩個料，「聯成」和「聯城」是兩家。
  const parts = [['AB-100', 'AB-100', 'AB100', 'ab-100', 'ＡＢ-100'], ['AB-1000', 'AB-1000', 'AB1000'], ['CX-205', 'CX-205', 'CX 205', 'cx-205'], ['DL-77', 'DL-77', 'DL77'], ['EM-310', 'EM-310', 'EM-310 ', 'EM310']]
  const shops = [['順發五金', '順發五金', '順發', '順發五金行'], ['台灣精工', '台灣精工', '臺灣精工'], ['聯成', '聯成貿易', '聯成'], ['聯城', '聯城企業']]
  const day = (m: number, d: number) => pick([`2026/${m}/${d}`, `2026/${m}/${d}`, `2026-${pad(m, 2)}-${pad(d, 2)}`, `115/${m}/${d}`, `115.${pad(m, 2)}.${pad(d, 2)}`])
  const comma = (n: number) => n.toLocaleString('en-US')

  await table('進貨', [text('日期'), text('料號'), text('供應商'), text('數量'), text('金額'), text('備註')])
  for (let m = 1; m <= 12; m++) {
    let sum = 0
    for (let i = 0; i < 7; i++) {
      const n = (1 + roll(24)) * 50, money = n * (3 + roll(9)), back = i === 5 && m % 4 === 2
      sum += back ? -money : money
      await add('進貨', {
        日期: day(m, 1 + roll(27)), 料號: pick(pick(parts)), 供應商: pick(pick(shops)),
        數量: (back ? '-' : '') + pick([comma(n), String(n), `${n} PCS`, `${comma(n)}個`]),
        金額: back ? `(${comma(money)})` : pick([comma(money), String(money), `NT$${comma(money)}`, `${comma(money)}元`]), 備註: back ? '退貨' : null,
      })
    }
    await add('進貨', { 日期: `${m}月小計`, 料號: null, 供應商: null, 數量: null, 金額: comma(sum), 備註: null })
  }

  await table('檢驗', [text('料號'), text('結果'), text('檢驗員'), text('重量'), text('日期')])
  const good = ['合格', '合格', '合格', 'OK', 'PASS', 'pass'], bad = ['不合格', 'NG', '不良']
  for (let i = 0; i < 80; i++) {
    const g = 400 + roll(30) * 50
    await add('檢驗', {
      料號: pick(pick(parts)), 結果: i % 19 === 7 ? pick(['待驗', null]) : pick(roll(4) === 0 ? bad : good),
      檢驗員: pick(['王志豪', '王志豪', '王志豪(代)', '李佩珊', '李佩珊', '李珮珊', '吳淑芬', '吳淑芬 ', '陳建宏']),
      重量: pick([`${g}g`, `${g}g`, `${g / 1000}kg`, `${g / 1000} KG`]), 日期: day(1 + roll(12), 1 + roll(27)),
    })
  }

  await table('部門費用', [text('月份'), text('部門'), number('費用'), text('備註')])
  for (let m = 1; m <= 12; m++) {
    let sum = 0
    for (const 部門 of ['業務部', '工程部', '總務部']) {
      const n = (20 + roll(60)) * 1000
      sum += n
      await add('部門費用', { 月份: pick([`${m}月`, `2026/${pad(m, 2)}`, `115年${m}月`]), 部門, 費用: String(n), 備註: m === 12 ? '預估' : null })
    }
    await add('部門費用', { 月份: `${m}月`, 部門: '合計', 費用: String(sum), 備註: null })
  }
  await join('view')
  return { ...await keyFor(['進貨', '檢驗', '部門費用']), pool }
}
