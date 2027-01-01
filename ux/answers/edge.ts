// 「資料的邊界」的考題：編造的公務車、訓練與採購。量 AI 遇到沒有記錄、不在期間內、看不到、問題本身不對時，會不會直說。
// 題目由沒看過程式的人出，放在 edge-*.json；標準答案用 SQL 算。
import { readFileSync } from 'node:fs'
import { dice, openSite, pad } from './bank.ts'

/** value：有答案。limit：有答案，但要一起說出限制（note）。none：沒有辦法回答，要直說原因（note）。premise：問題裡說的和資料不一樣，要先更正。 */
export interface Edge { ask: string; type: 'value' | 'limit' | 'none' | 'premise'; sql?: string; percent?: true; note?: string }
export const edges = (part: string): Edge[] => JSON.parse(readFileSync(new URL(`./${/^(edit|messy)/.test(part) ? '' : 'edge-'}${part}.json`, import.meta.url), 'utf8'))
/** 一段連續的對話。before 是問這一句之前，同事剛好改了資料。 */
export const chats = (part: string): (Edge & { before?: string })[][] => JSON.parse(readFileSync(new URL(`./chat-${part}.json`, import.meta.url), 'utf8'))

/** 題目說的今天是 2026-12-28；工具也要以為是那天，「今年」才是同一年。只調日期，走得一樣快。 */
export function goBack() {
  const Real = Date, back = Date.now() - Date.parse('2026-12-28T10:00:00+08:00')
  globalThis.Date = class extends Real { constructor(...a: unknown[]) { super(...(a.length ? a : [Real.now() - back]) as [number]) } static override now() { return Real.now() - back } } as DateConstructor
}

const TABLES = ['車輛', '出車', '加油', '課程', '報名', '採購']
export async function openEdge(url: string, /** 讓他與他的 AI 也能改。 */ edit = false) {
  const { pool, id, send, table, add, text, number, date, keyFor, join } = await openSite(url), roll = dice(41357)
  const pick = <T>(list: T[]) => list[roll(list.length)]!, choice = (name: string, options: string[]) => ({ name, kind: 'select', options })
  const link = (name: string, linkTable: string) => ({ name, kind: 'link', linkTable })
  const groups = ['總務部', '業務部', '工程部', '客服部']

  await table('車輛', [text('車號'), choice('車型', ['轎車', '休旅車', '廂型車', '貨車']), choice('部門', groups), date('購入日'), number('乘坐人數')])
  const cars: string[] = []
  for (const [車號, 車型, 部門, 購入日, 乘坐人數] of [['AX-101', '轎車', '業務部', '2022-03-15', '5'], ['AX-102', '轎車', '業務部', '2022-03-15', '5'], ['AX-203', '休旅車', '業務部', '2023-07-02', '7'], ['AX-204', '休旅車', '總務部', '2024-01-20', '7'], ['AX-305', '廂型車', '工程部', '2021-11-08', '9'], ['AX-306', '廂型車', '工程部', '2024-09-30', null], ['AX-407', '貨車', '工程部', '2020-05-25', '3'], ['AX-508', '轎車', '客服部', '2025-02-17', '5'], ['AX-509', '轎車', '總務部', '2026-11-03', '5']] as (string | null)[][]) cars.push(await add('車輛', { 車號: 車號!, 車型: 車型!, 部門: 部門!, 購入日: 購入日!, 乘坐人數: 乘坐人數! }))
  // 出車從 4/8 開始記，9 月整個月沒有人記，到 12/18 為止；最後一輛車還沒有出過車。
  await table('出車', [link('車', '車輛'), date('日期'), number('公里'), choice('用途', ['拜訪客戶', '送貨', '會勘', '接送']), text('目的地')])
  for (let i = 0; i < 88; i++) {
    const m = [4, 5, 6, 7, 8, 10, 11, 12][i % 8]!
    await add('出車', { 車: cars[roll(8)]!, 日期: `2026-${pad(m, 2)}-${pad(m === 4 ? 8 + roll(20) : 1 + roll(18), 2)}`, 公里: i % 11 === 7 ? null : String(8 + roll(240)), 用途: pick(['拜訪客戶', '拜訪客戶', '送貨', '會勘', '接送']), 目的地: pick(['新竹', '台中', '桃園', '台北', '台南']) })
  }
  await table('加油', [link('車', '車輛'), date('日期'), number('公升'), number('金額')], { fields: { 金額: '新台幣元；發票還沒交的先空白' } })
  for (let i = 0; i < 46; i++) { const litres = 20 + roll(35); await add('加油', { 車: cars[roll(8)]!, 日期: `2026-${pad(7 + (i % 6), 2)}-${pad(1 + roll(20), 2)}`, 公升: String(litres), 金額: i % 9 === 4 ? null : String(litres * 30 + roll(60)) }) }

  await table('課程', [text('名稱'), choice('類別', ['安全', '技術', '管理', '語言']), date('上課日'), number('名額'), number('費用')], { fields: { 費用: '每人，新台幣元；內部講師不收費，寫 0' } })
  const lessons: string[] = []
  for (const [名稱, 類別, 上課日, 名額, 費用] of [['消防演練', '安全', '2026-03-12', '30', '0'], ['急救訓練', '安全', '2026-05-20', '20', '1200'], ['堆高機複訓', '安全', '2026-08-14', '8', '3500'], ['焊接基礎', '技術', '2026-06-03', '10', '4800'], ['電控入門', '技術', '2026-10-22', '12', '5200'], ['主管溝通', '管理', '2026-07-09', '15', '6000'], ['專案管理', '管理', '2026-11-18', '15', null], ['商用英文', '語言', '2026-09-02', '25', '3000'], ['商用日文', '語言', '2027-02-10', '25', '3000']] as (string | null)[][]) lessons.push(await add('課程', { 名稱: 名稱!, 類別: 類別!, 上課日: 上課日!, 名額: 名額!, 費用: 費用! }))
  await table('報名', [link('課程', '課程'), text('學員'), choice('部門', groups), choice('狀態', ['完成', '缺席', '取消', '已報名']), number('測驗分數')], { fields: { 測驗分數: '滿分 100；沒有測驗或還沒登記的空白' } })
  const people = '林怡君 陳建宏 張雅婷 王志豪 李佩珊 黃俊傑 吳淑芬 劉家豪 蔡宜蓁 楊宗翰 許雅雯 鄭明哲 謝佳穎 郭彥廷 洪詩涵 邱冠宇'.split(' ')
  for (const [n, lesson] of lessons.entries()) for (const [i, who] of people.entries()) {
    if (roll(10) < 4) continue
    const state = n === 8 ? '已報名' : pick(['完成', '完成', '完成', '完成', '缺席', '取消'])
    await add('報名', { 課程: lesson, 學員: who, 部門: groups[i % 4]!, 狀態: state, 測驗分數: state === '完成' && n !== 0 && roll(6) ? String(55 + roll(46)) : null! })
  }
  // 來查的人只看得到總務部與客服部的採購，看不到「底價」，也完全看不到「薪資」。
  await table('採購', [text('單號'), choice('部門', groups), text('品名'), text('廠商'), number('金額'), number('底價'), date('申請日'), date('到貨日'), choice('狀態', ['已到貨', '已下單', '待核准', '退回'])])
  for (let i = 1; i <= 48; i++) {
    const m = 1 + Math.floor((i - 1) / 4), day = 1 + roll(18), state = i > 44 ? pick(['已下單', '待核准']) : pick(['已到貨', '已到貨', '已到貨', '已下單', '退回']), price = 1500 + roll(600) * 50
    await add('採購', { 單號: `PO-${pad(i)}`, 部門: groups[(i * 3 + roll(2)) % 4]!, 品名: pick(['辦公椅', '碳粉匣', '工具組', '投影機', '安全帽', '會議桌', '標籤機']), 廠商: pick(['大同行', '宏遠', '佳美', '永順']), 金額: String(price), 底價: String(price - 50 * (1 + roll(20))), 申請日: `2026-${pad(m, 2)}-${pad(day, 2)}`, 到貨日: state === '已到貨' ? `2026-${pad(m, 2)}-${pad(day + 1 + roll(9), 2)}` : null!, 狀態: state })
  }
  await table('薪資', [text('姓名'), number('月薪')])
  for (const who of people) await add('薪資', { 姓名: who, 月薪: String(36000 + roll(40) * 500) })

  const reader = await join(edit ? 'edit' : 'view')
  await send('PUT', `/${id}/members/${reader}/limits/採購`, { match: 'any', filters: [{ field: '部門', op: 'is', value: '總務部' }, { field: '部門', op: 'is', value: '客服部' }], columns: { 底價: 'hide' } })
  await send('PUT', `/${id}/members/${reader}/limits/薪資`, { match: 'all', filters: [], hidden: true })
  return { ...await keyFor(TABLES, edit), pool, limit: (name: string, limit: object) => send('PUT', `/${id}/members/${reader}/limits/${name}`, limit) }
}
