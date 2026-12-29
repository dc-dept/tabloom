// 測試用的照片：瀏覽器真的畫得出來，每一張顏色不同。全部是產生的，不是真的照片。
import { crc32, deflateSync } from 'node:zlib'

/** noise 讓檔案像手機拍的照片一樣大。 */
export function photo(n: number, width = 240, height = 160, noise = false): Buffer {
  const line = 1 + width * 3, raw = Buffer.alloc(line * height)
  const color = [(n * 67) % 200 + 40, (n * 131) % 200 + 40, (n * 29) % 200 + 40]
  let seed = n + 1
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    // 中間一個方塊，看得出有沒有變形或轉向。
    const inside = x > width / 4 && x < width * 0.75 && y > height / 3 && y < height * 0.8
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    for (let c = 0; c < 3; c++) raw[y * line + 1 + x * 3 + c] = (inside ? 255 - color[c]! : color[c]!) ^ (noise ? (seed >> (8 + c * 3)) & 31 : 0)
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4)
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}
