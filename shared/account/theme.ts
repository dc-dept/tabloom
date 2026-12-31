// 主題色：每一組只要一個顏色，其他的由它算出來，並保證字看得清楚。警示、過期這些顏色不在這裡，永遠一樣。

/** 個人的顯示方式，跟著帳號。 */
export interface Display {
  /** auto 是跟著電腦或手機的設定。 */
  mode: 'auto' | 'light' | 'dark'
  /** 字的大小，百分之幾。 */
  size: number
  density: 'compact' | 'normal' | 'roomy'
  /** THEMES 的代號；null 是用公司的，公司沒有設定就用原本的。 */
  theme: string | null
  /** 過年過節時換上應景的圖。 */
  festive: boolean
  /** 左側欄的寬度（字是標準大小時的點數）；沒有是原本的。 */
  side?: number
  /** 左側欄收起來，只留圖示。 */
  sideShut?: boolean
}
/** 左側欄的寬度範圍。 */
export const SIDE = { min: 180, usual: 214, max: 480 } as const
export const SIZES = [90, 100, 115, 130] as const
export const PLAIN: Display = { mode: 'auto', size: 100, density: 'normal', theme: null, festive: true }

/** 全公司一致的名稱、主色與標誌；空白或 null 表示沒有設定。 */
export interface Brand { name: string; color: string | null; /** data: 網址。 */ logo: string | null }
export const NO_BRAND: Brand = { name: '', color: null, logo: null }
export const BRAND_NAME = 30
/** 標誌存成文字後的長度上限。每次打開都要讀，所以不能太大。 */
export const LOGO_LENGTH = 140_000
export const LOGO_PATTERN = '^data:image/(png|jpeg|webp|svg\\+xml);base64,[A-Za-z0-9+/]+=*$'

/** 沒有紅色：紅色是過期與刪除，不拿來當一般的按鈕。 */
export const THEMES: Record<string, { name: string; color: string }> = {
  teal: { name: '墨綠', color: '#1c5546' }, blue: { name: '藍', color: '#1d5fbf' }, violet: { name: '紫', color: '#6b46c1' },
  green: { name: '綠', color: '#2a6f2f' }, plum: { name: '梅紫', color: '#9b2f7f' }, slate: { name: '灰藍', color: '#48607a' },
}

/** 畫面底色，和 style.css 的 --bg、--panel 一樣；主題色要在這些上面都看得清楚。 */
export const GROUNDS = { light: ['#ffffff', '#f3f5f3'], dark: ['#15191a', '#1c2121'] } as const
/** 一般大小的字在底色上要有的對比（WCAG AA）。 */
export const READABLE = 4.5

type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
/** 混進 part 這麼多的 b。 */
const mix = (a: string, b: string, part: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i]! - v) * part) as Rgb) }

const bright = (color: string) => {
  const [r, g, b] = rgb(color).map((v) => { const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }) as Rgb
  return .2126 * r + .7152 * g + .0722 * b
}
/** 兩個顏色的對比，1 到 21。 */
export const contrast = (a: string, b: string) => { const x = bright(a), y = bright(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05) }

export interface Accent { accent: string; /** 放在主色上面的字。 */ on: string; /** 選到的那一項的底色。 */ soft: string }

/** 一次調一點，直到在每一種底色上都看得清楚。原本就清楚的不動。 */
function readable(color: string, dark: boolean): Accent {
  const [bg] = GROUNDS[dark ? 'dark' : 'light']
  for (let step = 0; ; step++) {
    const accent = mix(color, dark ? '#ffffff' : '#000000', step / 50), soft = mix(bg, accent, dark ? .2 : .13)
    const on = dark ? mix('#000000', accent, .12) : '#ffffff'
    if (step === 50 || [...GROUNDS[dark ? 'dark' : 'light'], soft, on].every((c) => contrast(accent, c) >= READABLE)) return { accent, on, soft }
  }
}
export const accentsOf = (color: string) => ({ light: readable(color, false), dark: readable(color, true) })

/** 和警示的紅色分不出來。 */
export function looksLikeAlarm(color: string) {
  const [r, g, b] = rgb(color), top = Math.max(r, g, b), low = Math.min(r, g, b)
  if (top - low < 60 || top !== r) return false
  const hue = ((g - b) / (top - low)) * 60
  return hue > -20 && hue < 18
}
