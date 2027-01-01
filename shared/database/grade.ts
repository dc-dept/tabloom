import { meaning } from '../table/meaning.ts'
import type { FieldKind } from '../types.ts'

// 每一欄先建議一個等級，最後由那張表的負責人決定。只看名稱與內容的樣子，不用 AI，內容也不離開伺服器。
// 界線：公司裡查得到的（同事姓名、分機、負責人）是一般；和客戶有關的、外部的人的聯絡方式是敏感。

/** open 大家看得到；mask 不在名單上的人看到遮住的樣子；hide 不在名單上的人連這一欄都看不到。 */
export type Level = 'open' | 'mask' | 'hide'

/** 系統管理員可以整類打開或關掉的原則。 */
export const TOPICS = {
  customer: { name: '客戶是誰', level: 'mask', example: '客戶名稱、統編' },
  outsider: { name: '外部的人怎麼聯絡', level: 'mask', example: '窗口、電話、Email、地址' },
  private: { name: '同事的私人資料', level: 'mask', example: '生日、手機、住址、緊急聯絡人' },
  identity: { name: '證件與帳戶', level: 'hide', example: '身分證字號、護照、銀行帳號' },
  pay: { name: '薪資', level: 'hide', example: '月薪、獎金' },
  vendor: { name: '廠商是誰', level: 'mask', example: '廠商名稱、供應商' },
} as const satisfies Record<string, { name: string; level: Level; example: string }>
export type Topic = keyof typeof TOPICS

/** 全公司的原則。topics 是哪幾類要管；words 是另外指定的關鍵字，比 topics 優先。 */
export interface GradePolicy { topics: Topic[]; words: { word: string; level: Level }[] }
/** 廠商名稱預設不管：採購與維修紀錄到處都有，也沒有說它敏感。 */
export const GRADE_POLICY: GradePolicy = { topics: ['customer', 'outsider', 'private', 'identity', 'pay'], words: [] }

export interface GradeField { name: string; kind: FieldKind; /** 抽幾筆的內容，空白的不用給。 */ samples?: string[] }
export interface Grade {
  level: Level
  topic: Topic | 'word' | null
  /** 為什麼，直接給負責人看。 */
  why: string
  /** 長文字裡可能寫了客戶資料，系統看不出來，公開前請負責人看一下。 */
  look?: boolean
}

/** 每一筆就是一位外部的人或公司。 */
const OUTSIDE = ['客戶', '會員', '病患', '個案', '長者', '學生', '家長', '租客', '屋主', '住戶', '飼主', '志工', '捐款', '投遞']
const OUTSIDE_WORDS = /名片|往來|訪客|聯絡人|聯繫人|窗口名單|應徵|求職|貴賓|來賓|潛在|商機|業主|買家|買方|甲方|委託人|消費者/
/** 欄位名稱直接說是客戶，寫法 meaning.ts 認不得的。 */
const CUSTOMER_WORDS = /客戶|客人|顧客|客戶名|業主|買家|買方|甲方|委託人|消費者|\bclient|\bcustomer|\bend ?user/i
/** 那一欄填的就是外部的某個人。 */
const VISITOR = /^(主要)?(訪客|來賓|貴賓|應徵者|求職者|面試者|投訴人|申訴人)(姓名|名稱|名字)?$/
const STAFF_WORDS = /員工|同仁|同事|職員|人員|通訊錄|分機|值班|編制|組織|staff|employee/i
/** 說的是客戶的多寡、類別或時間，看了也不知道是誰。 */
const ABOUT = new Set(['數', '人數', '總人數', '類別', '狀態', '滿意', '日', '月', '月份', '金', '總', '名次', '進度', '案', '性質', '每單位', '小計', '預計', '實際', '上次', '下次'])
const GENERIC = /(數|數量|等級|級別|分級|類型|類別|分類|型態|來源|產業|行業|狀態|階段|滿意度|分數|評分|比例|占比|佔比|金額|日期|時間|時區|幣別|語言|國家|需求|反映|回饋|料號|品號)$/
const IDENTITY = /身[分份]證|護照|居留證|駕照|健保卡|信用卡|金融卡|(銀行|匯款|收款|轉帳|撥款|薪轉).{0,3}[帳賬][號戶]|^[帳賬]戶$|iban|swift|passport|\bssn\b|national ?id/i
const PAY = /薪資|薪水|薪等|薪級|調薪|津貼|月薪|年薪|底薪|本薪|時薪|獎金|分紅|待遇|\bsalary|\bbonus|\bwage/i
const PRIVATE = /(?<![發衛])生日|出生|住址|住家|戶籍|家電|緊急|血型|病史|過敏|健檢結果|婚姻|宗教|身高|體重|眷屬|birth/i
/** 公司給的聯絡方式，通訊錄查得到。 */
const OFFICE = /分機|公司電話|辦公室電話|內線|總機|代表號|\bext\b/i
const PHONE = /電話|手機|行動|傳真|聯絡方式|聯繫方式|\bline\b|微信|wechat|\btel|phone|mobile|\bfax/i
const MAIL = /e-?mail|信箱|郵件|\bmail/i
const ADDRESS = /地址|address/i
const CONTACT = /窗口|聯[絡繫]人|對口|contact/i
const COMPANY = /^(公司|公司名稱?|單位名稱|對方|對象|抬頭|公司抬頭|買受人|企業|company)$/i
const NAME = /^(姓名|名字|名稱|中文名|英文名|全名|name|full ?name)$/i
const PEOPLE_NAME = /姓名|名字|\bname/i
const VENDOR = /廠商|供應商|協力|外包商|經銷商|代理商|vendor|supplier/i
const TAX = /統編|統一編號|tax ?id/i
/** 送貨、會議、設備在哪裡，不是誰的地址。 */
const PLACE = /^(網址|ip|ip ?位址|位址|mac.*|倉.*|儲位|放在.*|存放.*|會議.*|設備.*)$/i

const digits = (s: string) => s.replace(/[\s-]/g, '')
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVXYWZIO'
/** 身分證與居留證號碼，連檢查碼一起算，料號剛好長得像時才不會認錯。 */
export function isNationalId(text: string) {
  const s = text.trim().toUpperCase()
  if (!/^[A-Z][1289A-D]\d{8}$/.test(s)) return false
  const first = LETTERS.indexOf(s[0]!) + 10, second = /\d/.test(s[1]!) ? Number(s[1]) : (LETTERS.indexOf(s[1]!) + 10) % 10
  const sum = Math.floor(first / 10) + (first % 10) * 9 + second * 8 + [...s.slice(2, 9)].reduce((n, d, i) => n + Number(d) * (7 - i), 0) + Number(s[9])
  return sum % 10 === 0
}
/** 信用卡號碼：開頭是 3 到 6，而且檢查碼對。 */
export function isCard(text: string) {
  const s = digits(text)
  if (!/^[3-6]\d{14,15}$/.test(s)) return false
  return [...s].reverse().reduce((n, d, i) => { const x = Number(d) * (i % 2 ? 2 : 1); return n + (x > 9 ? x - 9 : x) }, 0) % 10 === 0
}
const isMobile = (s: string) => /^(\+?886-?|0)9\d{2}[\s-]?\d{3}[\s-]?\d{3}$/.test(s.trim())
const isMail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())
const isHome = (s: string) => /[縣市].{0,12}[路街巷道].{0,10}\d+\s*號/.test(s)
const isCompany = (s: string) => /(股份有限公司|有限公司|企業社|工作室|\b(inc|ltd|corp|llc|gmbh)\b\.?)$/i.test(s.trim())
/** 長文字的某一段提到了誰或怎麼聯絡。 */
const mentions = (s: string) => /09\d{2}[\s-]?\d{3}[\s-]?\d{3}|[^\s@]+@[^\s@]+\.[a-z]{2,}|有限公司/i.test(s) || (s.toUpperCase().match(/\b[A-Z][1289A-D]\d{8}\b/g) ?? []).some(isNationalId)

type About = 'outside' | 'vendor' | 'staff' | null
/** 這張表的每一筆說的是誰。 */
export function audienceOf(table: string, fields: { name: string }[]): About {
  const said = meaning(table)
  const names = fields.map((f) => f.name)
  if (OUTSIDE.some((a) => said.has(a)) || OUTSIDE_WORDS.test(table) || CUSTOMER_WORDS.test(table)) return 'outside'
  if (VENDOR.test(table)) return 'vendor'
  // 有分機、工號或到職日的是同事名冊，叫什麼名字都一樣。
  if (STAFF_WORDS.test(table) || names.some((n) => /^(分機|內線|工號|員編|員工編號|到職日期?|職等)/.test(n))) return 'staff'
  const [first] = names
  if (first && CUSTOMER_WORDS.test(first) && !GENERIC.test(first)) return 'outside'
  if (first && VENDOR.test(first)) return 'vendor'
  return null
}

/** 每一欄的建議。看不出是同事還是外部的人時，當成敏感。 */
export function gradeFields(table: string, fields: GradeField[], policy: GradePolicy = GRADE_POLICY): Map<string, Grade> {
  const about = audienceOf(table, fields)
  // 拜訪紀錄這種表，每一筆都挑了一位客戶，寫的內容也就和客戶有關。
  const near = about === 'outside' || fields.some((f) => CUSTOMER_WORDS.test(f.name))
  return new Map(fields.map((f) => [f.name, gradeOne(about, near, f, policy)]))
}

function gradeOne(about: About, near: boolean, field: GradeField, policy: GradePolicy): Grade {
  const { kind } = field, name = field.name.normalize('NFKC').trim()
  const word = policy.words.filter((w) => w.word.trim() && name.toLowerCase().includes(w.word.trim().toLowerCase())).sort((a, b) => b.word.length - a.word.length)[0]
  if (word) return { level: word.level, topic: 'word', why: `名稱裡有系統管理員指定的「${word.word.trim()}」` }
  const found = topicOf(about, name, field)
  const samples = field.samples ?? []
  // 沒有管的那一類也不必提醒。
  if (found && policy.topics.includes(found.topic)) return { level: TOPICS[found.topic].level, ...found }
  const text = kind === 'longtext' || kind === 'text' && /備註|說明|摘要|重點|內容|紀錄|談了|聊了|note|remark|memo/i.test(name)
  if (text && (near || samples.some(mentions))) return { level: 'open', topic: null, why: '這種文字裡可能寫到客戶，系統看不出來，公開前請看一下內容', look: true }
  return { level: 'open', topic: null, why: '看不出有敏感的內容' }
}

function topicOf(about: About, name: string, { kind, samples = [] }: GradeField): { topic: Topic; why: string } | null {
  // 連結顯示的是對方那張表的名稱，遮不遮由那張表決定；勾選看不出是誰；人員是同事。
  if (kind === 'link' || kind === 'checkbox' || kind === 'person') return null
  const filled = samples.filter((s) => s.trim()), typed = kind === 'text' || kind === 'longtext'
  const most = (test: (s: string) => boolean, share = 0.6) => typed && filled.length >= 3 && filled.filter(test).length >= filled.length * share
  // 證件號碼漏掉的代價最大，所以少少幾筆也算。
  if (IDENTITY.test(name)) return { topic: 'identity', why: '名稱是證件或帳戶的號碼' }
  if (typed && (filled.filter(isNationalId).length >= Math.max(1, filled.length * 0.2) || most(isCard, 0.8))) return { topic: 'identity', why: '內容是證件或信用卡的號碼' }
  if (PAY.test(name) && !/獎金制度/.test(name)) return { topic: 'pay', why: '名稱和薪資有關' }

  const said = meaning(name), outside = about === 'outside', vendor = about === 'vendor'
  const measured = kind === 'number' || kind === 'date' || kind === 'datetime' || GENERIC.test(name)
  const whose = OUTSIDE.find((a) => said.has(a)) ?? CUSTOMER_WORDS.exec(name)?.[0] ?? VISITOR.exec(name)?.[0]
  if (whose && !measured && ![...said].some((a) => ABOUT.has(a))) return { topic: 'customer', why: '名稱說的是客戶或外部的人' }
  if (PRIVATE.test(name)) return outside || vendor ? { topic: 'outsider', why: '是外部的人的個人資料' } : { topic: 'private', why: '是個人的資料，通訊錄查不到' }
  if (measured) return null

  if (outside && (NAME.test(name) || COMPANY.test(name) || PEOPLE_NAME.test(name) || TAX.test(name))) return { topic: 'customer', why: '這張表記的是外部的人或公司' }
  if (VENDOR.test(name) || vendor && (NAME.test(name) || COMPANY.test(name) || TAX.test(name))) return { topic: 'vendor', why: '名稱說的是廠商' }
  if (OFFICE.test(name)) return outside || vendor ? { topic: 'outsider', why: '是外部的人的聯絡方式' } : null
  const reach = PHONE.test(name) || MAIL.test(name) || CONTACT.test(name) || ADDRESS.test(name) && !PLACE.test(name)
  if (reach) {
    if (outside || vendor) return { topic: 'outsider', why: '是外部的人的聯絡方式' }
    if (about === 'staff') return /手機|行動|mobile|\bline\b|微信|wechat/i.test(name) || ADDRESS.test(name) ? { topic: 'private', why: '是同事私人的聯絡方式' } : null
    return { topic: 'outsider', why: '看不出是同事還是外部的人的聯絡方式，先當成敏感' }
  }
  // 名稱看不出來時看內容。
  if (about !== 'staff' && (most(isMobile) || most(isMail) || most(isHome))) return { topic: 'outsider', why: '內容是電話、Email 或地址' }
  if (about === 'staff' && (most(isMobile) || most(isHome))) return { topic: 'private', why: '內容是手機或住址' }
  if (!vendor && most(isCompany)) return { topic: 'customer', why: '內容是公司名稱，看不出是不是客戶，先當成敏感' }
  if ((COMPANY.test(name) || TAX.test(name)) && !vendor) return { topic: 'customer', why: '看不出是不是客戶，先當成敏感' }
  return null
}
