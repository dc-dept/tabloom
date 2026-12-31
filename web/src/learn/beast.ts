// 絨絨獸的身體，都是自己畫的：一顆毛線球長出圈圈耳和一根橘色線頭，臀部的毛一路織成布，最後彎過頭頂變成拱門。
// 每個零件是純函式，回傳 SVG 字串，內容只由這裡的常數組成，不會放進使用者打的字。畫布是 200 × 200；造型在 SproutArt.tsx。
// 布上每一格是 tabloom 自己的圖樣（表格、打勾、長條圖…）。不要用菱形、鋸齒這類會像民族織品的花紋。
type At = [number, number]
interface Tail {
  /** 走向 */ P: At[]
  /** 半寬 */ w: number
  /** 毛的長度 */ root: number
  /** 每格長度 */ len: number
  cells: (keyof typeof MOTIF)[]
}
export interface Cloth {
  d: string
  l: string
  dm: string
  lm: string
  ac: string
  edge: string
  pic: string
  sel: string
  warp: string[]
}
interface Stage {
  h: At
  k: number
  r: number
  ear: number
  line: number
  face: keyof typeof FACE
  flat?: number
  b?: At
  bk?: number
  feet?: number
  fd?: number
  chest?: number
  up?: number
  tail?: Tail
}
const { PI, cos, sin, hypot, max, min, floor, ceil, atan2, abs } = Math
// ── 顏色 ──
const FUR = { hi: '#93cdb8', mid: '#51a28a', lo: '#2f7062', deep: '#1f5346', mix: '#b3d8c7' }
const INK = '#1b2b28',
  CREAM = '#fff8ec',
  OR = '#e06d1c',
  OR2 = '#ffb574',
  PALE = '#ffe3a6'
const CLOTH: Cloth = { d: '#1c5546', l: '#fff1da', dm: '#fff1da', lm: '#1c5546', ac: '#e8782a', edge: '#17463a', pic: FUR.mid, sel: '#e8782a', warp: ['#1c5546', '#e8782a', '#c99a63'] }
// ── 基本工具 ──
const f = (n: number) => String(Math.round(n * 10) / 10).replace(/^(-?)0\./, '$1.')
const p = (a: At) => f(a[0]) + ' ' + f(a[1])
const path = (d: string, a: string) => `<path d="${d}" ${a}/>`
const ln = (d: string, c: string, w: number, x = '') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${x}/>`
const g = (t: string, s: string) => `<g transform="${t}">${s}</g>`
const dot = (x: number, y: number, r: number, c: string, a = '') => `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${c}" ${a}/>`
const mir = (id: string, s: string) => `<g id="${id}">${s}</g><use href="#${id}" transform="scale(-1 1)"/>` // 左右對稱
const multi = (id: string, d: string, layers: [string, number, string?][]) =>
  `<defs><path id="${id}" d="${d}"/></defs><g fill="none" stroke-linecap="round" stroke-linejoin="round">${layers.map(([c, w, x = '']) => `<use href="#${id}" stroke="${c}" stroke-width="${w}" ${x}/>`).join('')}</g>` // 同一條線疊好幾層
const rad = (id: string, s: [number, string][], x = 0.5, y = 0.5, r = 0.6) =>
  `<radialGradient id="${id}" cx="${x}" cy="${y}" r="${r}">${s.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient>`
const smooth = (P: At[]) => {
  let d = 'M' + p(P[0]!)
  for (let i = 1; i < P.length - 1; i++) {
    const a = P[i]!,
      b = P[i + 1]!
    d += `Q${p(a)} ${p([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])}`
  }
  return d + 'L' + p(P.at(-1)!)
}
function fluff(cx: number, cy: number, rx: number, ry: number, n: number, amp: number, k = 0.5) {
  // 往下梳的毛邊；長短用固定算式打散
  let d = ''
  const st = (2 * PI) / n,
    at = (a: number, r: number): At => [cx + cos(a) * (rx + r), cy + sin(a) * (ry + r)]
  for (let i = 0; i < n; i++) {
    const a = i * st - PI / 2,
      m = a + st / 2,
      sk = cos(m) * k * st,
      j = abs(sin(i * 12.9898 + rx * 7.23) * 437.58) % 1,
      q = amp * (0.7 + j * 0.6)
    if (!i) d = 'M' + p(at(a, 0))
    d += `Q${p(at(a + st * 0.2 + sk * 0.3, q * 0.75))} ${p(at(m + sk, q))}Q${p(at(a + st * 0.85 + sk * 0.2, q * 0.45))} ${p(at(a + st, 0))}`
  }
  return d + 'Z'
}
const fur = (d: string, fill: string, w = 2.4) => path(d, `fill="${fill}" stroke="${fill}" stroke-width="${w}" stroke-linejoin="round"`)
function curve(P: At[]) {
  // 等距的曲線：給長度，回傳位置與法線
  const N = P.length - 1,
    raw = (v: number): At => {
      const t = max(0, min(N - 1e-4, v * N)),
        i = floor(t),
        u = t - i,
        a = P[max(0, i - 1)]!,
        b = P[i]!,
        c = P[i + 1]!,
        e = P[min(N, i + 2)]!
      const one = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - e[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + e[k]) * u * u * u)
      return [one(0), one(1)]
    }
  const T: number[] = [0]
  for (let i = 1; i <= 240; i++) {
    const a = raw((i - 1) / 240),
      b = raw(i / 240)
    T.push(T[i - 1]! + hypot(a[0] - b[0], a[1] - b[1]))
  }
  const pos = (v: number) => {
    const s = max(0, min(T[240]! - 0.01, v))
    let i = 1
    while (T[i]! < s) i++
    return raw((i - 1 + (s - T[i - 1]!) / (T[i]! - T[i - 1]!)) / 240)
  }
  return (s: number): { p: At; n: At } => {
    const a = pos(s - 1.5),
      b = pos(s + 1.5),
      L = hypot(b[0] - a[0], b[1] - a[1]) || 1
    return { p: pos(s), n: [-(b[1] - a[1]) / L, (b[0] - a[0]) / L] }
  }
}
// ── 布上的圖樣（中心 0,0，約 20 見方；c 主色、a 重點色）──
const MOTIF = {
  grid: (c: string, a: string) =>
    `<rect x="-10" y="-9" width="20" height="18" rx="2.6" fill="none" stroke="${c}" stroke-width="2"/>` +
    path('M-10 -9H10V-3.4H-10Z', `fill="${c}"`) +
    path('M-3 -3H4V3H-3Z', `fill="${a}"`) +
    ln('M-10 3H10M-3.3 -3V9M3.7 -3V9', c, 1.7),
  check: (c: string, a: string) => ln('M-8.5 .5L-2.5 7L9 -7', a, 5.6) + ln('M-8.5 -.5L-2.5 6L9 -8', c, 4.4),
  bars: (c: string, a: string) =>
    (
      [
        [-9.4, 7, c],
        [-3, 12, a],
        [3.4, 18, c],
      ] as const
    )
      .map(([x, h, k]) => `<rect x="${x}" y="${f(9 - h)}" width="5.4" height="${h}" rx="1.4" fill="${k}"/>`)
      .join(''),
  flower: (c: string, a: string) => [0, 1, 2, 3, 4].map((i) => dot(6 * sin(i * 1.2566), -6 * cos(i * 1.2566), 4.4, c)).join('') + dot(0, 0, 3.6, a),
  cursor: (c: string, a: string) =>
    path('M-5.5 -10L-5.5 7L-1.4 3.4L1.6 10L5 8.4L2 2L7.6 1.6Z', `fill="${c}" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"`) +
    ln('M7 -8.5l2.4 -1.5M4.5 -11l.6 -1.6M8.4 -4.6l2.6 .4', a, 1.8),
  star: (c: string) => path('M0 -10.5L3.1 -3.9L10.3 -3L5 2L6.4 9.2L0 5.7L-6.4 9.2L-5 2L-10.3 -3L-3.1 -3.9Z', `fill="${c}" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"`),
  shuttle: (c: string, a: string) => g('rotate(-35)', path('M-13 0Q-6 -6 0 -6T13 0Q6 6 0 6T-13 0Z', `fill="${c}"`) + `<rect x="-5.5" y="-2.6" width="11" height="5.2" rx="2.6" fill="${a}"/>`),
  paw: (c: string, a: string) =>
    `<ellipse cy="4" rx="6.4" ry="5" fill="${c}"/>` +
    (
      [
        [-8, -2.4],
        [-3, -7],
        [3, -7],
        [8, -2.4],
      ] as const
    )
      .map(([x, y]) => dot(x, y, 2.5, a))
      .join(''),
  bell: (c: string, a: string) =>
    path('M-8.5 5.5C-5.5 2 -7.5 -8 0 -8S5.5 2 8.5 5.5Z', `fill="${c}" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"`) + dot(0, 8.2, 2.5, a) + dot(0, -9.6, 1.9, a),
}
// ── 尾巴：毛 → 布 → 還沒織的經線 ──
// P 走向、w 半寬、root 毛的長度、len 每格長度、cells 圖樣、c 配色；tuft 可把尾端換成毛球
function tail(id: string, { P, w, root, len, cells }: Tail, c: Cloth) {
  const cv = curve(P),
    end = root + len * cells.length,
    W = (s: number) => w * (0.62 + 0.38 * min(1, s / (root * 0.9)))
  const at = (s: number, v: number): At => {
    const q = cv(s),
      k = W(s) * v
    return [q.p[0] + q.n[0] * k, q.p[1] + q.n[1] * k]
  }
  const strip = (a: number, b: number, v0: number, v1: number) => {
    const n = max(2, ceil((b - a) / 14)),
      A: At[] = [],
      B: At[] = []
    for (let i = 0; i <= n; i++) {
      const q = a + ((b - a) * i) / n
      A.push(at(q, v0))
      B.unshift(at(q, v1))
    }
    return 'M' + [...A, ...B].map(p).join('L') + 'Z'
  }
  const along = (a: number, v: number, step: number) => smooth(Array.from({ length: ceil((end - a) / step) + 1 }, (_, i) => at(min(end, a + i * step), v)))
  let s = ''
  for (let i = 0; i < 7; i++) {
    const v = -0.84 + i * 0.28
    s += ln(smooth([at(end - 3, v), at(end + 6, v), at(end + 12 + (i % 2) * 2.5, v * 1.02)]), c.warp[i % 3]!, 2.5)
  }
  s += ln(along(root - 4, -1.02, 18) + along(root - 4, 1.02, 18), c.pic, 3.8, 'stroke-dasharray="0 3.3"') // 布邊小毛圈
  cells.forEach((_, i) => {
    s += path(strip(root - (i ? 0 : 6) + i * len, root + (i + 1) * len, -1, 1), `fill="${i % 2 ? c.d : c.l}"`)
  })
  s += path(along(root, 0, 16), `fill="none" stroke="${c.edge}" stroke-width="${f(w * 1.96)}" stroke-dasharray=".5 2.7" opacity=".13"`) // 織紋
  cells.forEach((m, i) => {
    const q = cv(root + (i + 0.5) * len + (i ? 0 : 3)),
      a = (((((atan2(q.n[1], q.n[0]) * 180) / PI + 45) % 90) + 90) % 90) - 45,
      y = root + (i + 1) * len
    s += g(`translate(${p(q.p)}) rotate(${f(a)}) scale(${f(w / 14.5)})`, MOTIF[m](i % 2 ? c.dm : c.lm, c.ac))
    s += ln(smooth([at(y, -1.03), at(y + 0.8, 0), at(y, 1.03)]), c.sel, i == cells.length - 1 ? 3.2 : 2.2)
  })
  s += path(strip(root, end, 0.62, 1), 'fill="#0d2f27" opacity=".1"') + path(strip(root, end, -1, -0.7), 'fill="#fff" opacity=".2"')
  // 毛根：毛尖一撮一撮蓋到布上
  const n = 5
  let d = 'M' + p(at(0, -1))
  for (let i = 0; i < n; i++) {
    const a = (root * i) / n,
      b = (root * (i + 1)) / n
    d += `Q${p(at(a + 3, -1.25))} ${p(at(b + 1, -1.2))}L${p(at(b, -1))}`
  }
  for (let i = 0; i < 5; i++) {
    const v = -1 + i * 0.4
    d += `Q${p(at(root + 5, v + 0.02))} ${p(at(root + (i % 2 ? 10 : 7), v + 0.22))}Q${p(at(root + 4, v + 0.36))} ${p(at(root, v + 0.4))}`
  }
  for (let i = n; i > 0; i--) {
    const a = (root * i) / n,
      b = (root * (i - 1)) / n
    d += `L${p(at(a + 1, 1.2))}Q${p(at(b + 3, 1.25))} ${p(at(b, 1))}`
  }
  let h = ''
  for (let i = 1; i < 4; i++) for (const v of [-0.45, 0.1, 0.55]) h += 'M' + p(at((root * i) / 4 + v * 4, v)) + 'L' + p(at((root * i) / 4 + 7 + v * 4, v * 1.05))
  return s + fur(d + 'Z', `url(#${id}F)`, 1.4) + ln(h, FUR.hi, 1.5, 'opacity=".75"')
}
// ── 身體（原點是身體中心；chest 1 是挺胸）──
const body_ = (id: string, chest = 0) =>
  fur(fluff(0, 0, 20 + chest * 1.5, 18, 14, 4.6), `url(#${id}F)`) +
  path(fluff(0, 1 - chest * 2, 12.5 + chest * 2, 13.5, 11, 2.6), `fill="${CREAM}"`) +
  ln([0, 1, 2].map((y) => [-1, 0, 1].map((x) => `M${x * 6 - 2} ${y * 6 - 4}l2 2.4l2 -2.4`).join('')).join(''), '#e2bd8f', 1.3)
const legs = (id: string, d = 11) =>
  mir(
    id + 'l',
    g(
      `translate(${-d} 0)`,
      ln('M1.5 -11V-2', FUR.lo, 12) + path('M-9 0C-9 -7 9 -7 9 0C9 5.5 -9 5.5 -9 0Z', `fill="${CREAM}" stroke="#d9b88c" stroke-width="1"`) + ln('M-3 1.4v2.4M.5 1.4v2.4', OR, 1.4),
    ),
  )
const paw = ([x, y]: At) => path(fluff(x, y, 4.9, 4.7, 8, 1.3), `fill="${CREAM}" stroke="${FUR.lo}" stroke-width=".9"`)
// 手臂：肩 → 肘 → 掌；id 每隻手要不同
const limb = (id: string, a: At, b: At, c: At) =>
  multi(id, `M${p(a)}Q${p(b)} ${p(c)}`, [
    [FUR.lo, 10],
    [FUR.mid, 8.2],
    [FUR.hi, 1.8, 'stroke-dasharray="2 4" opacity=".8" x="-1" y="-1.5"'],
  ]) + paw(c)
// 抓住布邊的手掌：指頭在布的正面，m=1 指頭朝左
const grip = (x: number, y: number, r = 0) =>
  g(
    `translate(${x} ${y}) rotate(${r})`,
    path(
      'M5 -5.5C1 -8 -3 -6.5 -7 -5.800C-9.5 -5.3 -9.5 -2.2 -7 -2.100C-10 -2 -10 1.5 -7 1.600C-9.5 1.9 -9 5 -6.5 5.200C-2 5.6 2 7 5 5C8.5 2.5 8.5 -3 5 -5.500Z',
      `fill="${CREAM}" stroke="${FUR.lo}" stroke-width="1"`,
    ) + ln('M-6.5 -2.100H-2.500M-6.5 1.600H-2.5', '#d9b88c', 1.1),
  )
// ── 頭：一顆蓬鬆的毛線球（原點是球心，約 44×40）──
function strands(id: string, rot: number, b0: number, b1: number, n: number, c: string) {
  // 一束平行的毛線，兩端收在球緣
  const L = 46,
    arc = (b: number) => `M${-L} 0C${f(-L * 0.72)} ${f(b * 1.33)} ${f(L * 0.72)} ${f(b * 1.33)} ${L} 0`
  let a = ''
  for (let i = 0; i < n; i++) a += arc(b0 + ((b1 - b0) * i) / (n - 1))
  return g(
    `rotate(${rot})`,
    path(arc(b0 - 3) + `C${f(L * 0.72)} ${f((b1 + 3) * 1.33)} ${f(-L * 0.72)} ${f((b1 + 3) * 1.33)} ${-L} 0Z`, `fill="${FUR.lo}"`) +
      multi(id, a, [
        [c, 4.6],
        [FUR.hi, 1.4, 'opacity=".8" y="-1.3"'],
      ]),
  )
}
const head = (id: string) =>
  fur(fluff(0, 0, 43, 39, 19, 7.5), `url(#${id}H)`) +
  `<clipPath id="${id}C"><ellipse rx="42.5" ry="38.5"/></clipPath><g clip-path="url(#${id}C)">` +
  strands(id + 's1', -14, -36, -8, 6, FUR.mid) +
  strands(id + 's2', 38, -32, -15, 4, '#60b097') +
  strands(id + 's3', -52, -33, -23, 3, FUR.mid) +
  '</g>' +
  ln('M-37 -20l-7 -2M-30 -29l-6 -4M-18 -36l-3 -5M20 -35l4 -5M31 -28l6 -4M38 -18l7 -2', FUR.mid, 3.4) +
  // 臉：兩瓣眼窩加寬寬的下巴，邊緣先過渡一層淺綠；臉頰長出毛線
  mir(id + 'k', path('M-30 6Q-38 4 -47 8Q-43 10 -42 13Q-48 13 -53 18Q-46 18 -43 21Q-46 23 -49 28Q-40 28 -28 30Z', `fill="${CREAM}" stroke="${FUR.mix}" stroke-width="2.4" stroke-linejoin="round"`)) +
  multi(id + 'w', fluff(-17, 8, 18.5, 18, 13, 3.6, 0.4) + fluff(17, 8, 18.5, 18, 13, 3.6, 0.4) + fluff(0, 20, 31, 14, 17, 4, 0.35), [
    [FUR.mix, 6.5, `fill="${FUR.mix}"`],
    [CREAM, 1.4, `fill="${CREAM}"`],
  ])
// 圈圈耳：毛線繞成的圈，中間是空的；c 是 [暗邊, 主色, 亮線]
function ear(id: string, k = 1, [a, b, c]: readonly [string, string, string] = [FUR.deep, FUR.mid, FUR.hi], at = '-35 -28') {
  const e = (s: string, w: number, x = '') => `<ellipse rx="11.5" ry="13.5" fill="none" stroke="${s}" stroke-width="${w}" ${x}/>`
  return mir(id + 'e', g(`translate(${at}) rotate(-40) scale(${k}) translate(0 -5)`, e(a, 9) + e(b, 7) + e(c, 7, 'stroke-dasharray="1.5 2.6" opacity=".75"')))
}
// 線頭；戴帽子時不畫
const thread = (id: string, k = 1) =>
  g(
    `translate(0 ${f(40 * k - 40)}) scale(${k})`,
    multi(id + 't', 'M-5 -36C-6 -48 -2 -54 6 -59C15 -65 12 -75 4 -74C-5 -73 -4 -61 6 -59C13 -57.5 19 -60 23 -65', [
      [FUR.deep, 6.6],
      [OR, 4.8],
      [OR2, 1.2, 'x="-.8" y="-.8"'],
    ]),
  )
// ── 臉 ──
const X = 17
const eyeOpen = (x: number, [dx, dy]: At = [0, 0], k = 1) =>
  g(
    `translate(${x} 6) scale(${f(k * 1.14)})`,
    `<g class="sprout-eyes"><ellipse rx="6.6" ry="8.2" fill="${INK}"/>` +
      path('M-4.8 3.6Q0 9.8 4.8 3.6Q0 6.6 -4.8 3.6Z', 'fill="#d98a3e"') +
      dot(1.7 + dx, -3 + dy, 2.9, '#fff') +
      dot(-2.4 + dx * 0.6, 2 + dy * 0.6, 1.3, '#fff') +
      '</g>',
  )
const lid = (x: number, y: number, tilt = 0) =>
  g(`translate(${x} 6) rotate(${tilt})`, path(`M-9.5 -12H9.5V${y}Q0 ${y - 2.4} -9.5 ${y}Z`, `fill="${CREAM}"`) + ln(`M-7.8 ${f(y + 0.2)}Q0 ${f(y - 2.4)} 7.8 ${f(y + 0.2)}`, INK, 2.2))
const shut = (x: number, k: number, y = 7) => ln(`M${x - 6.5} ${y}Q${x} ${y + k} ${x + 6.5} ${y}`, INK, 2.8)
const brow = (x: number, y: number, t: number) => g(`translate(${x} ${y}) rotate(${t})`, ln('M-4.2 .6Q0 -1.8 4.2 .6', FUR.deep, 2.6))
const FACE = {
  sleepy: () =>
    shut(-X, 5, 8) +
    eyeOpen(X, [0, 2]) +
    lid(X, 1.5, 4) +
    brow(X, -6, 6) +
    ln('M-3 18.5Q0 17 3.5 19', INK, 1.7) +
    path('M4.2 19.4C6.8 22.6 6.4 25 4.6 25S2.6 22.6 4.2 19.4Z', 'fill="#a9d6e6" stroke="#6fa9bf" stroke-width=".6"'),
  curious: () => eyeOpen(-X, [2, 2.6], 1.08) + eyeOpen(X, [2, 2.6], 1.08) + brow(-X, -8, -8) + brow(X, -10, 10) + `<ellipse cx="1" cy="19" rx="2.3" ry="2.8" fill="#7b2f2a"/>`,
  giggle: () => shut(-X, -8, 9) + shut(X, -8, 9) + brow(-X, -6, -8) + brow(X, -6, 8) + path('M-7 17.5Q0 19.5 7 17.5Q5 25 0 25T-7 17.5Z', 'fill="#7b2f2a"'),
  content: () => shut(-X, 6, 6) + shut(X, 6, 6) + brow(-X, -5, -6) + brow(X, -5, 6) + ln('M-5 17.5Q0 22.5 5 17.5', INK, 1.8),
  focus: () => eyeOpen(-X, [-1.4, 5.4], 0.96) + eyeOpen(X, [-1.4, 5.4], 0.96) + brow(-X, -7, -5) + brow(X, -7, 5) + ln('M-3.6 18.6Q0 20.6 3.6 18.6', INK, 1.9),
  proud: () =>
    eyeOpen(-X) +
    eyeOpen(X, [0, 0], 1.04) +
    brow(-X, -7, 4) +
    brow(X, -10, 16) +
    path('M-8 17.5Q2 20 11 13.5Q10.5 25 2 25.500Q-5 25.5 -8 17.500Z', 'fill="#7b2f2a"') +
    path('M-6.2 18.100Q2 20 10.4 14.700Q10.2 17.4 9.6 18.600Q2 23 -4.8 20.600Z', 'fill="#fff"') +
    ln('M10 12.600l2.6 1.3', INK, 1.7),
  cheer: () =>
    eyeOpen(-X) +
    eyeOpen(X) +
    brow(-X, -8, -8) +
    brow(X, -8, 8) +
    path('M-8 16.5Q0 18.5 8 16.5Q7.5 27.5 0 27.5T-8 16.5Z', 'fill="#7b2f2a"') +
    path('M-4.6 25.6Q0 21.5 4.6 25.6Q0 28.4 -4.6 25.6Z', 'fill="#f08a78"'),
  munch: () => eyeOpen(-X, [1, 1]) + eyeOpen(X, [1, 1]) + brow(-X, -8, 0) + brow(X, -9, 10) + ln('M-5 18.5Q0 21.5 6 18', INK, 1.8),
  wink: () => eyeOpen(-X) + shut(X, -8, 9) + brow(-X, -8, -6) + brow(X, -6, 10) + path('M-7 17.5Q0 19.5 7 17.5Q5 25 0 25T-7 17.5Z', 'fill="#7b2f2a"'),
  doze: () => shut(-X, 6, 8) + shut(X, 6, 8) + brow(-X, -4, -6) + brow(X, -4, 6) + '<ellipse cy="19.500" rx="2.4" ry="2.8" fill="#7b2f2a"/>' + ln('M46 -22h9l-9 10h9M58 -38h7l-7 8h7', '#7d6bd0', 3),
  shades: () => path('M-34 -5H34V0Q34 15 18.500 15T4 2H-4Q-4 15 -18.500 15T-34 0Z', 'fill="#22282c"') + ln('M-25 0l6 8M11 0l6 8', '#ffffff88', 3) + ln('M-5 19Q0 23 6 18', INK, 1.9),
}
const face = (name: keyof typeof FACE) =>
  '<ellipse cy="12.6" rx="2.5" ry="1.8" fill="#6b4030"/>' +
  [-1, 1]
    .map((m) => `<ellipse cx="${m * 26}" cy="16.5" rx="5.4" ry="3.8" fill="#f0855f" opacity=".4"/>` + ln(`M${m * 24} 17.8l${m * 1.2} -2.8M${m * 27} 17.8l${m * 1.2} -2.8`, '#d8603c', 1.3))
    .join('') +
  FACE[name]()
// ── 帽子（頭的座標）：線頭織成帽子的一部分 ──
const wool = (cx: number, cy: number, r: number) =>
  path(fluff(cx, cy, r, r, 9, r * 0.2), 'fill="#fff8e8" stroke="#d8b98c" stroke-width=".9"') +
  ln(`M${f(cx - r * 0.42)} ${f(cy + 1)}a${f(r * 0.42)} ${f(r * 0.42)} 0 1 1 ${f(r * 0.5)} ${f(r * 0.4)}`, '#d8b98c', 1.5)
const GEAR = {
  crown: (id: string) =>
    (
      [
        [-27, -33, -24, 15],
        [-14, -38, -11, 18],
        [0, -40, 0, 25],
        [14, -38, 11, 18],
        [27, -33, 24, 15],
      ] as const
    )
      .map(([x, y, r, h], i) =>
        g(
          `translate(${x} ${y}) rotate(${r})`,
          multi(id + 'h' + i, `M-6 2C-6 ${f(-h * 0.7)} -2.4 ${-h} 0 ${-h - 2}C2.4 ${-h} 6 ${f(-h * 0.7)} 6 2`, [
            [FUR.deep, 6],
            [OR, 4.2],
            [OR2, 1.1],
          ]) + dot(0, -h - 4, 2.9, PALE, 'stroke="#b8641a" stroke-width=".9"'),
        ),
      )
      .join('') +
    multi(id + 'h5', 'M36 -25C46 -20 40 -11 47 -8', [
      [FUR.deep, 5.4],
      [OR, 3.8],
    ]) +
    multi(id + 'h6', 'M-36 -25Q0 -52 36 -25', [
      [FUR.deep, 10],
      [OR, 7.6],
      ['#a8480c', 7.6, 'stroke-dasharray="1.3 4.2" stroke-linecap="butt"'],
      [OR2, 1.2, 'y="-1.8"'],
    ]) +
    dot(0, -39, 9.5, '#a8480c', `stroke="${FUR.deep}" stroke-width="1.4"`) +
    g('translate(0 -39) scale(.68)', MOTIF.star(PALE)),
  knot: (id: string) =>
    g(
      'translate(0 -34)',
      multi(id + 'h0', 'M0 0C-14 -14 -20 2 0 0C14 -14 20 2 0 0M0 0L-6 9M0 0L6 9', [
        [FUR.deep, 6],
        [OR, 4],
      ]) + dot(0, 0, 3.6, PALE, 'stroke="#b8641a"'),
    ),
  sheep: (id: string) =>
    (
      [
        [-24, -33, 9.5],
        [24, -33, 9.5],
        [-14, -43, 11],
        [14, -43, 11],
        [0, -49, 11.5],
        [0, -36, 11],
      ] as const
    )
      .map(([x, y, r]) => wool(x, y, r))
      .join('') +
    multi(id + 'h0', 'M-33 -25Q0 -40 33 -25', [
      [FUR.deep, 6],
      [OR, 4],
      [OR2, 1.1, 'y="-.8" stroke-dasharray="2.5 3"'],
    ]),
}
// 羊角：放在圈圈耳的位置
const horns = (id: string) => {
  const P: At[] = []
  for (let i = 0; i <= 24; i++) {
    const a = 0.5 - (i / 24) * 7.4,
      r = 18 - i * 0.56
    P.push([cos(a) * r, sin(a) * r])
  }
  return mir(
    id + 'e',
    g(
      'translate(-45 -17)',
      multi(id + 'n', smooth(P), [
        ['#8a5a1e', 9.2],
        ['#f3cf87', 7.2],
        ['#c9964a', 7.2, 'stroke-dasharray="1.1 2.9" stroke-linecap="butt"'],
      ]),
    ),
  )
}
// 獅鬃：一圈一圈的毛線，墊在頭後面
const mane = () =>
  (
    [
      [56, '#9c4414', 0],
      [50, '#d8691d', 0.5],
      [43, '#f6a443', 0],
    ] as const
  )
    .map(([r, c, q]) => {
      let d = ''
      const n = 15
      for (let i = 0; i < n; i++) {
        const a = ((i + q) / n) * 2 * PI,
          k = r * (1 + 0.07 * sin(a)),
          t = (b: number, m: number) => p([cos(a + b) * m * 1.04, sin(a + b) * m])
        d += `M${t(-0.1, 28)}C${t(-0.24, k * 1.02)} ${t(-0.12, k * 1.16)} ${t(0, k * 1.14)}C${t(0.14, k * 1.12)} ${t(0.24, k * 1.02)} ${t(0.1, 28)}`
      }
      return path(d, `fill="${c}" stroke="#6f2f0c" stroke-width="1"`) + ln(d, '#ffd08a', 1, 'opacity=".55" transform="scale(.95)"')
    })
    .join('')
// ── 身上（身體座標）──
// 自己織的領巾：第 6 階專屬
const scarf = (id: string, { a, b, e } = { a: OR, b: CREAM, e: '#a8480c' }) =>
  g(
    'translate(-4 -4) rotate(5)',
    ln('M-6 23v4M-2 23.500v4M2 23.500v4M6 23v4', e, 2) +
      path('M-8 -6H8L9 23H-9Z', `fill="${a}" stroke="${e}" stroke-width="1.2" stroke-linejoin="round"`) +
      path('M-8.7 17H8.800V20.500H-8.800Z', `fill="${b}"`) +
      g('translate(0 7) scale(.62)', MOTIF.star(b)),
  ) +
  multi(id + 'v', 'M-18 -14Q0 -3 18 -14', [
    [e, 11],
    [a, 8.8],
    [b, 8.8, 'stroke-dasharray="2.6 7" stroke-linecap="butt"'],
  ])
// ── 六個階段 ──
// h 頭中心、k 頭縮放、r 歪頭、b 身體中心、bk 身體縮放、feet 腳底、fd 腳距、ear 耳大小、line 線頭大小
const ARCH: At[] = [
  [114, 162],
  [150, 168],
  [174, 145],
  [181, 104],
  [171, 60],
  [141, 27],
  [100, 17],
  [60, 27],
  [30, 54],
  [20, 92],
  [22, 110],
]
const HALF: At[] = [
  [110, 162],
  [147, 168],
  [172, 146],
  [180, 104],
  [168, 54],
  [134, 24],
  [94, 20],
  [62, 32],
]
const STAGES: Stage[] = [
  { h: [92, 143], k: 0.84, r: -7, ear: 0.5, line: 0.7, face: 'sleepy', flat: 0.88 },
  {
    h: [86, 125],
    k: 0.76,
    r: 10,
    ear: 0.66,
    line: 0.8,
    face: 'curious',
    b: [86, 158],
    bk: 0.8,
    feet: 175,
    fd: 14,
    tail: {
      P: [
        [96, 164],
        [122, 171],
        [148, 162],
        [161, 137],
        [158, 107],
        [148, 90],
      ],
      cells: ['grid'],
      root: 40,
      len: 34,
      w: 14,
    },
  },
  {
    h: [82, 115],
    k: 0.78,
    r: -6,
    ear: 0.8,
    line: 0.86,
    face: 'giggle',
    b: [82, 155],
    bk: 0.87,
    feet: 175,
    tail: {
      P: [
        [92, 162],
        [124, 170],
        [152, 156],
        [166, 124],
        [166, 90],
        [176, 68],
      ],
      cells: ['grid', 'check'],
      root: 42,
      len: 35,
      w: 14.5,
    },
  },
  {
    h: [67, 109],
    k: 0.81,
    r: 4,
    ear: 0.9,
    line: 0.9,
    face: 'content',
    b: [76, 154],
    bk: 0.95,
    feet: 176,
    tail: {
      P: [
        [84, 164],
        [106, 174],
        [123, 165],
        [118, 142],
        [117, 116],
        [125, 88],
        [137, 60],
        [147, 34],
      ],
      cells: ['grid', 'check', 'bars'],
      root: 64,
      len: 32,
      w: 14,
    },
  },
  { h: [92, 109], k: 0.84, r: -4, ear: 1, line: 0.82, face: 'focus', b: [92, 154], bk: 1.02, feet: 177, tail: { P: HALF, cells: ['grid', 'check', 'bars', 'flower'], root: 52, len: 44, w: 15 } },
  {
    h: [100, 105],
    k: 0.92,
    r: -5,
    ear: 1.02,
    line: 0.76,
    face: 'proud',
    b: [100, 151],
    bk: 1.24,
    feet: 178,
    fd: 13,
    chest: 1,
    up: 4,
    tail: { P: ARCH, cells: ['grid', 'check', 'bars', 'flower', 'cursor', 'star', 'shuttle'], root: 50, len: 41, w: 14.5 },
  },
]
// 有背後造型時，尾巴改用收在右側的短版
const SHORT: Tail = {
  P: [
    [114, 164],
    [144, 171],
    [165, 160],
    [174, 138],
    [172, 112],
    [163, 90],
  ],
  cells: ['grid', 'check'],
  root: 50,
  len: 28,
  w: 13,
}
const shuttle = (x: number, y: number, r: number, k = 1) =>
  g(
    `translate(${x} ${y}) rotate(${r}) scale(${k})`,
    path('M-20 0Q-10 -7 0 -7T20 0Q10 7 0 7T-20 0Z', 'fill="#d3965a" stroke="#6e4220" stroke-width="1.3"') +
      ln('M-13 -2.8Q0 -7 12 -3.2', '#ffe0b5', 1.3) +
      '<rect x="-8.5" y="-3.6" width="17" height="7.2" rx="3.4" fill="#5b3416"/><rect x="-6.5" y="-2.8" width="13" height="5.6" rx="2.5" fill="#e8782a"/>' +
      ln('M-3.5 -2.6v5.2M0 -2.6v5.2M3.5 -2.6v5.2', OR2, 1),
  )
// 手勢（身體座標）
const ARMS = {
  reach: (id: string) => limb(id + 'a', [-14, -4], [-22, 3], [-15, 9]) + limb(id + 'b', [14, -4], [24, -3], [28, 4]),
  weave: (id: string) => shuttle(0, 4, -5, 1.05) + limb(id + 'a', [-15, -7], [-30, 0], [-17, 6]) + limb(id + 'b', [15, -7], [30, 0], [17, 3]),
  hips: (id: string) => limb(id + 'a', [-15, -8], [-39, -7], [-19, 8]) + limb(id + 'b', [15, -8], [39, -7], [19, 8]),
  rest: (id: string) => limb(id + 'a', [-14, -6], [-27, 3], [-20, 11]) + limb(id + 'b', [14, -6], [28, 2], [22, 11]),
  up: (id: string) => limb(id + 'a', [-14, -6], [-36, 2], [-37, -15]) + limb(id + 'b', [14, -6], [36, 2], [37, -15]),
}
const defs = (id: string) =>
  rad(
    id + 'H',
    [
      [0, FUR.hi],
      [0.6, FUR.mid],
      [1, '#3f8874'],
    ],
    0.42,
    0.28,
    0.75,
  ) +
  rad(
    id + 'F',
    [
      [0, '#7bbfa9'],
      [0.55, FUR.mid],
      [1, '#367a69'],
    ],
    0.42,
    0.2,
    0.85,
  )

/** 換一款布：深色與重點色，每一款造型可以有自己的尾巴。 */
export const cloth = (d: string, ac: string, l = '#fff1da'): Cloth => ({ d, l, dm: l, lm: d, ac, edge: d, pic: d, sel: ac, warp: [d, ac, l] })

export const BODIES = STAGES.length
export interface Pose {
  /** 坐在小窩裡或背後有東西：尾巴收短，不做大動作。 */ tucked: boolean
  /** 身上穿了別的，不圍自己的領巾。 */ dressed: boolean
  cloth?: Cloth
  face: keyof typeof FACE | null
  glasses: boolean
  cheer: boolean
  /** 牠自己的毛線做的頭飾；other 是別的帽子，none 沒戴。loose 是線頭還看得到的。 */ hat: 'none' | 'loose' | 'other' | 'cap' | 'crown' | 'goat' | 'leo'
}
/** 一隻的每一層，由後往前：tail、body、head、arms；at 是帽子、脖子、背後要放的位置。id 是字首，同一頁每隻不同。 */
export function beast(id: string, stage: number, o: Pose) {
  const S = STAGES[stage] ?? STAGES[0]!,
    k = S.bk ?? 0.62,
    b: At = S.b ?? [S.h[0] + 2, S.h[1] + 37],
    feet = S.feet ?? 178,
    B = (s: string) => g(`translate(${p(b)}) scale(${k})`, s)
  const hug = stage === 3 && !o.tucked && !o.cheer,
    weave = stage === 4 && !o.tucked && !o.cheer,
    c = o.cloth ?? CLOTH
  const short = S.tail && stage > 2 && (o.tucked || (stage === 3 && o.cheer))
  const t = short ? g(`translate(${b[0] - 100} 0)`, tail(id, SHORT, c)) : S.tail ? tail(id, S.tail, c) : ''
  const fluffs = (a: At, z: At) => path(fluff(a[0], a[1], 9, 4.6, 10, 1.3, 0.2) + fluff(z[0], z[1], 9, 4.6, 10, 1.3, 0.2), `fill="${CREAM}" stroke="${FUR.lo}" stroke-width=".9"`)
  let back = stage > 2 && !short ? t : t && `<g class="sprout-wag">${t}</g>`,
    arms = '',
    front = ''
  if (weave) {
    const q = curve(HALF)(S.tail!.root + S.tail!.len * 4 + 1).p
    back = ln(`M${p(q)}C${f(q[0] - 30)} ${f(q[1] + 4)} 46 40 34 62C20 88 38 100 32 124C28 144 48 162 72 158`, OR, 2.6) + back
  }
  if (!S.b) {
    back =
      multi(id + 'z', 'M124 160C138 154 144 172 158 173C174 173 174 158 165 159C155 161 164 176 182 171', [
        [FUR.deep, 5.6],
        [OR, 4],
        [OR2, 1.1, 'x="-.6" y="-.7"'],
      ]) + fur(fluff(125, 161, 7, 6.5, 9, 3), `url(#${id}F)`, 1)
    front = fluffs([73, 174], [106, 175])
  } else if (o.cheer) arms = B(ARMS.up(id))
  else if (o.tucked) arms = B(ARMS.rest(id))
  else if (stage === 1) arms = B(ARMS.reach(id))
  else if (stage === 2) arms = o.dressed ? B(ARMS.rest(id)) : B(limb(id + 'a', [-14, -6], [-25, 3], [-18, 11])) + limb(id + 'b', [95, 149], [113, 144], [94, 131])
  else if (hug) arms = limb(id + 'b', [88, 145], [106, 160], [126, 148]) + grip(133, 146, -14)
  else if (weave) arms = B(ARMS.weave(id))
  else arms = B(ARMS.hips(id))
  const body = S.b ? g(`translate(${b[0]} ${feet}) scale(${k})`, legs(id, S.fd)) + B(body_(id, S.chest)) : ''
  const ears = o.hat === 'cap' ? '' : o.hat === 'goat' ? horns(id) : o.hat === 'leo' ? ear(id, 1.02, ['#7a340d', '#d8691d', '#ffc777'], '-36 -36') : ear(id, S.ear)
  const top = o.hat === 'crown' ? GEAR.crown(id) : o.hat === 'goat' ? GEAR.sheep(id) : o.hat === 'leo' ? GEAR.knot(id) : ''
  const glasses = o.glasses
    ? `<g fill="#ffffff33" stroke="#8a4f2a" stroke-width="2.6"><circle cx="${-X}" cy="6" r="13.5"/><circle cx="${X}" cy="6" r="13.5"/><path d="M-3.500 4q3.500-3 7 0" fill="none"/></g>`
    : ''
  const turn = `translate(${p(S.h)}) rotate(${S.r}) scale(${S.k}${S.flat ? ' ' + f(S.k * S.flat) : ''})`
  return {
    defs: defs(id),
    tail: hug ? '' : back,
    body: body + (hug ? back + grip(134, 121, -6) : ''),
    head: g(
      turn,
      (o.hat === 'leo' ? mane() : '') +
        ears +
        (o.hat === 'none' || o.hat === 'loose' ? thread(id, S.line) : '') +
        head(id) +
        g(`translate(0 ${-(S.up ?? 0)})`, face(o.face ?? (o.cheer ? 'cheer' : S.face)) + glasses) +
        top,
    ),
    scarf: stage === 5 && !o.dressed ? B(o.hat === 'crown' ? scarf(id, { a: '#ffdc94', b: '#2b2350', e: '#b87a26' }) : scarf(id)) : '',
    arms: arms + front,
    /** 帽子照頭的座標；身上與背後照身體的座標。 */ at: { head: turn, neck: `translate(${p(b)}) scale(${k})`, x: b[0], lift: S.b ? 0 : 30 },
  }
}
/** 只有頭的小小一隻，當朋友。 */
export const cub = (id: string) => ear(id, 0.6) + thread(id, 0.8) + head(id) + face('curious')
