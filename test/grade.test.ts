import { expect, test } from 'vitest'
import { GRADE_POLICY, gradeFields, isCard, isNationalId, type Level } from '../shared/database/grade.ts'
import type { FieldKind } from '../shared/types.ts'

/** 欄位名稱後面：* 是敏感，! 是機密，? 是請負責人看一下；其他是一般。冒號後面是類型，沒寫就是單行文字。 */
const TABLES: Record<string, string> = {
  同事通訊錄: '姓名 部門 職稱 分機 Email 手機* 到職日:date',
  員工資料: '工號 姓名 部門 主管 身分證字號! 生日:date* 戶籍地址* 緊急聯絡人* 銀行帳號! 血型*',
  人員名冊: '員編 中文名 英文名 內線 座位',
  教育訓練簽到: '課程 姓名 部門 簽到時間:datetime 時數:number',
  尾牙報名: '姓名 部門 攜眷人數:number 葷素:select',
  停車證申請: '申請人:person 車牌號碼 車型 有效期限:date',
  公務車預約: '車號 用車人:person 目的地 出發時間:datetime 里程:number',
  設備清單: '財產編號 設備名稱 保管人 存放地點 IP位址 購入日期:date 金額:number',
  資訊設備: '主機名稱 IP MAC位址 作業系統 負責人 備註:longtext',
  會議室預約: '會議室 主題 預約人 開始:datetime 結束:datetime',
  客戶主檔: '客戶代號* 客戶名稱* 統一編號* 產業:select 等級:select 負責業務 電話* 傳真* 地址* 備註:longtext?',
  客戶聯絡人: '姓名* 公司* 職稱 電話* 手機* Email* 生日:date*',
  Customers: 'Name* Country Phone* Email* Address* Owner',
  客訴紀錄: '案件編號 客戶* 產品 問題描述:longtext? 嚴重度:select 客訴日期:date 處理人',
  送樣紀錄: '料號 客戶名稱* 收件人 收件地址* 送樣日:date 數量:number 客戶需求:longtext?',
  專案清單: '專案名稱 終端客戶* 專案經理 狀態:select 開始日:date 結束日:date',
  業績統計: '月份 業務 客戶數:number 成交金額:number 達成率:number',
  報價單: '報價單號 客戶:link 品項 單價:number 數量:number 有效日:date',
  滿意度調查: '客戶名稱* 客戶滿意度:number 填寫日期:date 建議:longtext?',
  拜訪紀錄: '客戶:link 日期:date 拜訪人:person 談了什麼:longtext?',
  名片: '姓名* 公司* 職稱 電話* Email* LINE*',
  廠商名單: '廠商名稱 統一編號 聯絡人* 電話* Email* 付款條件',
  採購紀錄: '採購單號 供應商 品名 數量:number 交期:date 採購人員',
  維修紀錄: '設備 故障情形:longtext 維修廠商 維修日:date 費用:number',
  合約清單: '合約編號 合約名稱 對方* 起始日:date 到期日:date 承辦人',
  訪客登記: '姓名* 單位名稱* 來訪日期:date 受訪人 車號',
  應徵者名單: '姓名* 應徵職缺* 學歷 期望薪資! 電話* 面試日期:date',
  表單窗口: '表單名稱 用途 負責單位 負責人 分機 網址',
  會議待辦: '事項 負責人:person 期限:date 狀態:select 補充:longtext',
  異常追蹤: '發生日:date 工單 異常類別:select 原因:longtext 對策:longtext 負責人',
  韌體版本: '版本 適用料號 釋出日:date 變更內容:longtext 負責人 狀態:select',
  產品規格: '料號 產品名稱 容量:number 介面 溫度等級:select 規格書:file',
  值班表: '日期:date 值班人:person 班別:select 代班人:person',
  文具申請: '品名 數量:number 申請人 申請日:date 已領取:checkbox',
  零用金: '日期:date 項目 金額:number 經手人 收據號碼',
  門禁卡: '卡號 持卡人:person 狀態:select',
  來賓登記: '來賓* 公司* 拜訪對象:person 日期:date',
  聯絡紀錄: '電話* 內容:longtext 日期:date',
}
const mark = (s: string) => {
  const [, name, kind, tail] = /^([^:*!?]+)(?::([a-z]+))?([*!?]?)$/.exec(s)!
  return { name: name!, kind: (kind ?? 'text') as FieldKind, want: tail === '*' ? 'mask' : tail === '!' ? 'hide' : tail === '?' ? 'look' : 'open' }
}

test('照名稱分級：該遮的一欄都不漏，不該遮的很少遮', () => {
  const missed: string[] = [], over: string[] = []
  for (const [table, said] of Object.entries(TABLES)) {
    const fields = said.split(' ').map(mark), grades = gradeFields(table, fields)
    for (const f of fields) {
      const { level, look } = grades.get(f.name)!, got: Level | 'look' = look ? 'look' : level
      if (f.want === 'open') { if (got === 'mask' || got === 'hide') over.push(`${table}.${f.name}`) }
      else if (got !== f.want) missed.push(`${table}.${f.name}：${got}`)
    }
  }
  expect({ missed, over }).toEqual({ missed: [], over: [] })
})

const one = (table: string, name: string, samples: string[] = [], policy = GRADE_POLICY, kind: FieldKind = 'text') => gradeFields(table, [{ name, kind, samples }], policy).get(name)!

test('名稱看不出來時看內容', () => {
  // 編造的號碼，只有檢查碼是對的。
  expect(isNationalId('A123456789')).toBe(true)
  expect(isNationalId('A123456788')).toBe(false)
  expect(isCard('4111 1111 1111 1111')).toBe(true)
  expect(isCard('4111 1111 1111 1112')).toBe(false)
  expect(one('資料', '欄位 1', ['A123456789', '', '不詳', '待補']).level).toBe('hide')
  expect(one('資料', '料號', ['A123456788', 'B223456780', 'C112233445']).level).toBe('open')
  expect(one('資料', '欄位 1', ['0912-000-111', '0912000222', '0912 000 333']).level).toBe('mask')
  expect(one('資料', '欄位 1', ['海風股份有限公司', '大樹有限公司', '晨光企業社']).level).toBe('mask')
  // 只有一兩筆看不出規律；證件例外。
  expect(one('資料', '欄位 1', ['0912-000-111']).level).toBe('open')
  expect(one('資料', '補充', ['請聯絡 0912-000-111'], GRADE_POLICY, 'longtext')).toMatchObject({ level: 'open', look: true })
})

test('同樣是電話，看是哪一種表', () => {
  expect(one('員工名冊', '電話').level).toBe('open')
  expect(one('客戶名單', '電話').level).toBe('mask')
  expect(one('資料', '電話')).toMatchObject({ level: 'mask', why: expect.stringContaining('看不出') })
})

test('系統管理員的原則：整類關掉，或指定關鍵字', () => {
  const vendor = { ...GRADE_POLICY, topics: [...GRADE_POLICY.topics, 'vendor' as const] }
  expect(one('採購', '廠商').level).toBe('open')
  expect(one('採購', '廠商', [], vendor).level).toBe('mask')
  expect(one('專案', '客戶', [], { ...GRADE_POLICY, topics: [] }).level).toBe('open')
  const words = { ...GRADE_POLICY, words: [{ word: '代號', level: 'hide' as const }, { word: '客戶代號', level: 'open' as const }] }
  expect(one('專案', '專案代號', [], words).level).toBe('hide')
  // 寫得比較長的先算；空白的關鍵字不會變成每一欄都符合。
  expect(one('專案', '客戶代號', [], words)).toMatchObject({ level: 'open', topic: 'word' })
  expect(one('專案', '狀態', [], { ...GRADE_POLICY, words: [{ word: ' ', level: 'hide' }] }).level).toBe('open')
})
