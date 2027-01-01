// 把虛構的名片畫成像手機拍的照片。node ux/cards/draw.ts 資料夾
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { CARDS, PHOTOS } from './cards.ts'

export async function draw(to: string): Promise<Record<string, string>> {
  mkdirSync(to, { recursive: true })
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), files: Record<string, string> = {}
  try {
    // 檔名像手機給的，看不出是名片。
    for (const [i, [name, cards]] of Object.entries(PHOTOS).entries()) {
      const page = await browser.newPage({ viewport: { width: 1100, height: cards.length * 640 + 80 } })
      await page.setContent(`<body style="margin:0;background:linear-gradient(120deg,#8a6f55,#5d4a38);font-family:sans-serif">${cards.map(([id, side, tilt]) => `<div style="position:relative;width:900px;height:520px;margin:90px auto 120px;background:#fdfcf8;box-shadow:0 12px 30px #0008;transform:rotate(${tilt}deg);overflow:hidden">${CARDS[id]!.html[side]}</div>`).join('')}</body>`)
      await page.screenshot({ path: files[name] = `${to}/IMG_${4021 + i}.jpg`, type: 'jpeg', quality: 82 })
      await page.close()
    }
  } finally { await browser.close() }
  return files
}
if (process.argv[1]?.endsWith('cards/draw.ts')) console.log(await draw(process.argv[2]!))
