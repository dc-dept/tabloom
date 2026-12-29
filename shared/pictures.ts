// 圖片欄位：格子裡只存一小段代號（或網址），圖檔另外放在 tabloom 的設定資料庫。前後端共用。

import { FILE_REF } from './files.ts'

/** 代號是圖檔與小圖內容的 SHA-256，所以同一張圖只存一份。 */
const REF = /^tabloom:image\/([0-9a-f]{64})$/
/** 欄位收得下的內容；PostgreSQL 與 JavaScript 都看得懂的寫法。 */
export const PICTURE_VALUE = String.raw`^(tabloom:image/[0-9a-f]{64}|https?://\S+)$`

export const pictureRef = (hash: string) => `tabloom:image/${hash}`
export const refHash = (v: unknown) => (typeof v === 'string' ? REF.exec(v)?.[1] ?? null : null)
/** 寫成文字時，代號對人沒有意義；附件只留檔名。 */
export const withoutRefs = (text: string) => text.replaceAll(/tabloom:image\/[0-9a-f]{64}/g, '（圖片）').replaceAll(new RegExp(FILE_REF, 'g'), '')
export const isPictureValue = (v: string) => new RegExp(PICTURE_VALUE).test(v)

/** 一張圖最多多大；手機拍的照片在瀏覽器裡先縮小，所以通常只有幾百 KB。 */
export const MAX_PICTURE = 2 * 1024 * 1024
/** 一次最多問幾張。 */
export const MAX_READ = 24
/** 格子裡的小圖。 */
export const MAX_THUMB = 200 * 1024
/** 縮小後，長的那一邊最多幾個像素。 */
export const PICTURE_SIDE = 1600
export const THUMB_SIDE = 320

/** 由內容判斷是哪一種圖，不看檔名；SVG 裡面可以有程式，所以不收。 */
export function pictureType(b: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  const starts = (at: number, ...bytes: number[]) => bytes.every((x, i) => b[at + i] === x)
  if (starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  return starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50) ? 'image/webp' : null
}

const primes = (n: number) => { const all: number[] = []; for (let x = 2; all.length < n; x++) if (all.every((p) => x % p)) all.push(x); return all }
const fraction = (x: number) => ((x - Math.floor(x)) * 0x100000000) | 0
const K = Int32Array.from(primes(64), (p) => fraction(Math.cbrt(p)))
const START = Int32Array.from(primes(8), (p) => fraction(Math.sqrt(p)))

/** 內部網站常常不是 https，那時瀏覽器沒有 crypto.subtle，所以自己算。 */
export function sha256(data: Uint8Array): string {
  const padded = new Uint8Array(((data.length + 8) >> 6 << 6) + 64)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer), h = START.slice(), w = new Int32Array(64)
  view.setUint32(padded.length - 8, Math.floor(data.length / 0x20000000))
  view.setUint32(padded.length - 4, data.length << 3)
  const turn = (x: number, n: number) => (x >>> n) | (x << (32 - n))
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getInt32(at + i * 4); continue }
      const a = w[i - 15]!, b = w[i - 2]!
      w[i] = (w[i - 16]! + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + w[i - 7]! + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10))) | 0
    }
    let [a, b, c, d, e, f, g, last] = h as unknown as [number, number, number, number, number, number, number, number]
    for (let i = 0; i < 64; i++) {
      const one = (last + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0
      const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      last = g; g = f; f = e; e = (d + one) | 0; d = c; c = b; b = a; a = (one + two) | 0
    }
    for (const [i, v] of [a, b, c, d, e, f, g, last].entries()) h[i] = (h[i]! + v) | 0
  }
  return [...h].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('')
}
