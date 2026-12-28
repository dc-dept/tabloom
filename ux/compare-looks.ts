/**
 * 把兩個資料夾裡同名的畫面截圖放在一起比：node ux/compare-looks.ts 原本 改過 輸出
 * 只列出不一樣的畫面，不判斷對錯；改了畫面本來就會不一樣，由改的人看是不是只動到想改的地方。
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from './world.ts'

const [before, after, out] = process.argv.slice(2) as [string, string, string]
mkdirSync(out, { recursive: true })
const pngs = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png')) : [])
const old = new Set(pngs(before)), now = pngs(after)
const same = (f: string) => readFileSync(join(before, f)).equals(readFileSync(join(after, f)))

const browser = await launch()
const page = await browser.newPage()
const url = (dir: string, f: string) => `data:image/png;base64,${readFileSync(join(dir, f)).toString('base64')}`
/** 有多少比例的地方看得出差別。同一個畫面每次畫出來，字會差不到一個點，所以手機的圖先縮回一倍，也容許上下挪動一點。 */
const share = (f: string) => page.evaluate(async (urls) => {
  const [a, b] = await Promise.all(urls.map(async (u) => { const i = new Image(); i.src = u; await i.decode(); return i })) as [HTMLImageElement, HTMLImageElement]
  if (a.width !== b.width || a.height !== b.height) return 1
  const k = a.height > 1000 ? 3 : 1, w = Math.floor(a.width / k), h = Math.floor(a.height / k)
  const [x, y] = [a, b].map((i) => { const c = new OffscreenCanvas(w, h).getContext('2d')!; c.imageSmoothingQuality = 'high'; c.drawImage(i, 0, 0, w, h); return c.getImageData(0, 0, w, h).data }) as [Uint8ClampedArray, Uint8ClampedArray]
  /** p 的這一點，在 q 的同一點或旁邊找不找得到差不多的顏色。 */
  const near = (p: Uint8ClampedArray, q: Uint8ClampedArray, r: number, c: number) => {
    const i = (r * w + c) * 4
    for (let dr = -3; dr <= 3; dr++) for (let dc = -1; dc <= 1; dc++) {
      const j = ((r + dr) * w + c + dc) * 4
      if (Math.abs(p[i]! - q[j]!) + Math.abs(p[i + 1]! - q[j + 1]!) + Math.abs(p[i + 2]! - q[j + 2]!) < 60) return true
    }
    return false
  }
  let n = 0
  for (let r = 3; r < h - 3; r++) for (let c = 1; c < w - 1; c++) if (!near(x, y, r, c) || !near(y, x, r, c)) n++
  return n / (w * h)
}, [url(before, f), url(after, f)])

const changed: { name: string; note: string; both: boolean }[] = []
for (const f of now) {
  const name = f.slice(0, -4)
  if (!old.has(f)) { changed.push({ name, note: '新的畫面', both: false }); continue }
  const part = same(f) ? 0 : await share(f)
  if (part > 0.0015) changed.push({ name, note: `${(part * 100).toFixed(part < 0.01 ? 2 : 0)}%`, both: true })
}
await browser.close()
const gone = [...old].filter((f) => !now.includes(f)).map((f) => f.slice(0, -4))

for (const c of changed) {
  if (c.both) copyFileSync(join(before, `${c.name}.png`), join(out, `${c.name}（原本）.png`))
  copyFileSync(join(after, `${c.name}.png`), join(out, `${c.name}（改過）.png`))
}
const img = (n: string) => `<img src="${encodeURIComponent(n)}.png" alt="${n}">`
writeFileSync(join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>畫面有哪些不同</title><style>body{font:16px/1.5 system-ui;margin:24px}div{display:flex;gap:16px;align-items:start}img{max-width:48%;border:1px solid #ccc}</style><h1>左邊是原本，右邊是改過</h1>${changed.map((c) => `<h2>${c.name}：${c.note}</h2><div>${c.both ? img(`${c.name}（原本）`) : ''}${img(`${c.name}（改過）`)}</div>`).join('')}`)

const text = ['## 和 main 比，畫面有哪些不同', '', ...(old.size ? [] : ['main 還沒有這項檢查，下次才能比。', '']),
  ...(changed.length ? ['| 畫面 | 差多少 |', '| --- | --- |', ...changed.map((c) => `| ${c.name} | ${c.note} |`)] : [`${now.length} 個畫面都和 main 一樣。`]),
  ...(gone.length ? ['', `不見的畫面：${gone.join('、')}`] : []), ''].join('\n')
console.log(text)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
