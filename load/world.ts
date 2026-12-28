/** 壓力測試用的假資料與連線。只透過 tabloom 的 API，所以對任何測試站都能跑。 */

export const BASE = process.env.LOAD_URL ?? 'http://localhost:3000'
export const PASSWORD = 'correct horse battery'
export const PEOPLE = Number(process.env.LOAD_PEOPLE ?? 50)
export const ROWS = Number(process.env.LOAD_ROWS ?? 100_000)

export const email = (i: number) => `user${i}@example.com`
/** 前三分之一可以改，其他人只查資料；每十位有一位只看得到自己部門的。 */
export const canEdit = (i: number) => i % 3 === 0
export const isLimited = (i: number) => i % 10 === 1

export class Failed extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(`${status} ${message}`)
    this.status = status
  }
}

/** 一位使用者的瀏覽器。 */
export class Browser {
  cookie = ''
  async send<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${BASE}/api${path}`, {
      method, signal: AbortSignal.timeout(120_000),
      headers: { cookie: this.cookie, 'x-time-zone': 'Asia/Taipei', ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
    const text = await res.text()
    for (const c of res.headers.getSetCookie()) if (c.startsWith('tabloom_session=')) this.cookie = c.split(';')[0]!
    if (!res.ok) throw new Failed(res.status, text.slice(0, 300))
    return (res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as T
  }
  async login(who: string) {
    await this.send('POST', '/login', { email: who, password: PASSWORD })
    return this
  }
}

export const DEPARTMENTS = ['業務', '採購', '研發一', '研發二', '品保', '製造', '倉管', '資訊', '總務', '人資', '財務', '法務', '測試', '封裝', '客服', '行銷', '專案', '廠務', '工安', '稽核']
export const KINDS = ['示波器', '電源供應器', '筆記型電腦', '螢幕', '投影機', '治具', '顯微鏡', '烤箱', '推車', '印表機']
export const STATES = ['可借用', '借出中', '維修中', '校正中', '報廢']
export const PLACES = ['一樓倉庫', '二樓實驗室', '三樓辦公區', '四樓會議室', '五樓無塵室', '地下室']
const BRANDS = ['Alpha', 'Bravo', 'Cosmo', 'Delta', 'Everest', 'Falcon', 'Granite']
const NOTES = ['', '', '', '外殼有刮傷，不影響使用', '附電源線與說明書', '借出前請先登記', '2024 年更換過電池', '需要搭配轉接頭才能連到新的機台，請先向保管人確認']
const SURNAMES = '陳林黃張李王吳劉蔡楊許鄭謝郭洪', NAMES = '雅婷志明家豪淑芬俊傑怡君建宏美玲宗翰佳穎'

/** 固定的亂數，每次產生的資料都一樣。 */
export function random(seed: number) {
  let s = seed >>> 0
  return (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n) }
}
const pad = (n: number, w = 2) => String(n).padStart(w, '0')

export const staffName = (i: number) => `${SURNAMES[i % 15]}${NAMES[(i * 7) % 20]}${NAMES[(i * 3 + 1) % 20]}${i}`
export const STAFF = 600
export const FIELDS = ['編號', '名稱', '類別', '狀態', '地點', '部門', '保管人', '數量', '單價', '購入日期', '下次校正', '盤點過', '備註']
export function deviceRow(i: number) {
  const r = random(i * 7919 + 13)
  const kind = KINDS[r(KINDS.length)]!
  const date = (from: number, years: number) => `${from + r(years)}-${pad(1 + r(12))}-${pad(1 + r(28))}`
  return [`EQ${pad(i, 6)}`, `${BRANDS[r(BRANDS.length)]} ${kind} ${pad(i, 5)}`, kind, STATES[r(STATES.length)]!, PLACES[r(PLACES.length)]!,
    DEPARTMENTS[r(DEPARTMENTS.length)]!, staffName(r(STAFF)), String(1 + r(20)), String((1 + r(5000)) * 10), date(2015, 11), r(4) ? date(2026, 3) : '',
    r(2) ? '是' : '否', NOTES[r(NOTES.length)]!]
}
