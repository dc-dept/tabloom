// 像從 Excel 匯進來的資料：同一家有好幾種寫法、重複登記、測試的列、數量寫成文字。量 AI 會不會只算到其中一種寫法就說是全部。
// 題目由沒看過程式的人出，放在 messy-*.json；標準答案用 SQL 算。
import { dice, openSite, pad } from './bank.ts'

export async function openMessy(url: string) {
  const { pool, table, add, text, number, date, keyFor, join } = await openSite(url), roll = dice(90173)
  const pick = <T>(list: T[]) => list[roll(list.length)]!
  // 每一組是同一家，越前面越常用；「宏遠」和「宏源」是兩家。
  const shops = [['宏遠科技', '宏遠科技', '宏遠', '宏遠科技股份有限公司', '宏遠 科技'], ['宏源電子', '宏源電子', '宏源'], ['大同行', '大同行', '大同行 ', '大 同行'], ['佳美文具', '佳美', '佳美文具', '佳美文具行'], ['ABC 物流', 'abc物流', 'ABC物流', 'ＡＢＣ物流'], ['永順五金', '永順五金', '永順']]
  const groups = [['業務部', '業務部', '業務', '業務部 '], ['總務部', '總務部', '總務'], ['工程部', '工程部', '工程部', 'RD工程部'], ['客服部', '客服', '客服部']]
  const states = [['已完成', '已完成', '完成', 'OK'], ['處理中', '處理中', '處理中', '進行中'], ['取消', '取消', '已取消', '作廢']]
  const people = ['林怡君', '陳建宏', '張雅婷', '王志豪', '李佩珊', '黃俊傑', '吳淑芬', '劉家豪']

  await table('請購', [text('單號'), text('廠商'), text('品名'), text('申請人'), text('部門'), number('金額'), date('申請日'), text('狀態'), text('備註')])
  for (let i = 1; i <= 96; i++) {
    const row = { 單號: `PR-${pad(i)}`, 廠商: pick(pick(shops)), 品名: pick(['碳粉匣', '辦公椅', '工具組', '標籤機', '安全帽', '運費', '螺絲包']), 申請人: pick(people), 部門: pick(pick(groups)), 金額: String(500 + roll(400) * 50), 申請日: `2026-${pad(1 + Math.floor((i - 1) / 8), 2)}-${pad(1 + roll(27), 2)}`, 狀態: pick(pick([states[0]!, states[0]!, states[0]!, states[1]!, states[2]!])), 備註: null as string | null }
    if (i === 40) row.備註 = '退貨，金額應為負數'
    await add('請購', row)
    // 同一張單登記了兩次。
    if (i === 23 || i === 61 || i === 78) await add('請購', { ...row, 備註: i === 61 ? '重複登記，請忽略' : null })
  }
  await add('請購', { 單號: 'TEST', 廠商: '測試', 品名: '測試', 申請人: '林怡君', 部門: '總務部', 金額: '999999', 申請日: '2026-06-15', 狀態: 'OK', 備註: '測試用，請忽略' })

  const goods = [['A4 紙', 'A4紙', 'Ａ４紙', 'A4影印紙'], ['原子筆（藍）', '藍色原子筆', '原子筆(藍)', '藍筆'], ['原子筆（紅）', '紅色原子筆', '紅筆'], ['電池 3 號', '3號電池', '三號電池'], ['電池 4 號', '4號電池', '四號電池']]
  await table('領用', [text('品名'), text('數量'), text('領用人'), text('部門'), date('日期')], { fields: { 數量: '寫數字就好，單位看品名' } })
  for (let i = 0; i < 70; i++) { const n = 1 + roll(9); await add('領用', { 品名: pick(pick(goods)), 數量: pick([String(n), String(n), String(n), `${n}包`, `${n} 個`, `${n}盒`]), 領用人: pick(people), 部門: pick(pick(groups)), 日期: `2026-${pad(7 + (i % 6), 2)}-${pad(1 + roll(27), 2)}` }) }

  await table('客戶', [text('名稱'), text('城市'), text('電話'), text('負責人'), date('建立日')])
  const clients = ['海豚雲端', '海豚 雲端', '海豚雲端股份有限公司', '山貓設計', '山猫設計', '北極星旅行社', '北極星旅遊', '青鳥書店', '青鳥書店（二店）', '藍鯨物流', '藍鯨物流 ', '雲雀烘焙', '銀杏診所', '白鷺印刷', '赤狐健身', '灰熊搬家', '灰熊搬家公司', '紅隼保全', '綠蜥園藝', '黑豹機車']
  const cities = [['台北市', '台北', '臺北市'], ['新北市', '新北'], ['台中市', '臺中', '台中'], ['高雄市', '高雄']]
  for (const [i, 名稱] of clients.entries()) await add('客戶', { 名稱, 城市: pick(pick(cities)), 電話: i === 2 ? '02-2700-0001' : i < 2 ? ['02-27000001', '(02)2700-0001'][i]! : `0${2 + (i % 6)}-${2600 + i * 7}-${pad(1000 + i * 31, 4)}`, 負責人: pick(people), 建立日: `202${4 + (i % 3)}-${pad(1 + roll(12), 2)}-${pad(1 + roll(27), 2)}` })
  await join('view')
  return { ...await keyFor(['請購', '領用', '客戶']), pool }
}
