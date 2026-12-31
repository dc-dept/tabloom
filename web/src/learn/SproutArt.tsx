import type { ReactNode } from 'react'
import { SIGNS, YEARS } from './signs.tsx'
import { isGlory, SKINS, type Worn } from '../../../shared/learn/sprout.ts'

// 絨絨獸：從一顆毛球長出耳朵、尾巴與花，最後有三條會發光的尾巴。每一階的輪廓都不同，毛茸茸的臉和大眼睛一直都在。
// 都是自己畫的 SVG，畫布是 200 × 200。顏色不跟著深色模式變，像一張貼紙。
// 身體用比較細的格子畫（BEAST 換算到畫布）；帽子、小窩、朋友與背景直接照畫布。
const INK = '#3a2b45', GOLD = '#ffe08a'
const BEAST = 'translate(13 3) scale(.58)'
const url = (id: string) => `url(#beast-${id})`
const COLORS: Record<string, [string, string]> = {
  fur: ['#fffcf8', '#e6d8f3'], glow: ['#ffffff', '#cfbcf5'], tail: ['#fffafc', '#f3a5cb'], star: ['#ffe6f6', '#9477ee'], cape: ['#7a65dc', '#2f2a78'], gold: ['#fff2b8', '#e9a93a'], wing: ['#ffffff', '#b9dcff'], light: ['#fff3c4', '#ff9ed2'], petal: ['#fff1f5', '#ff9dbb'],
}
const Defs = () => <defs>{Object.entries(COLORS).map(([id, [from, to]]) => <linearGradient key={id} id={`beast-${id}`} x1="0" y1="0" x2=".25" y2="1"><stop offset="0" stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient>)}</defs>

/** 一圈一圈的毛邊。 */
const fluff = (cx: number, cy: number, rx: number, ry: number, tufts: number, out: number) => {
  const at = (i: number, more: number) => { const a = (i / tufts) * 2 * Math.PI - Math.PI / 2; return `${(cx + (rx + more) * Math.cos(a)).toFixed(1)} ${(cy + (ry + more) * Math.sin(a)).toFixed(1)}` }
  return `M${at(0, 0)}${Array.from({ length: tufts }, (_, i) => `Q${at(i + 0.5, out)} ${at(i + 1, 0)}`).join('')}Z`
}
const Both = ({ children }: { children: ReactNode }) => <>{children}<g transform="matrix(-1 0 0 1 300 0)">{children}</g></>
const Star = ({ x, y, size = 1, color = '#fff6c9' }: { x: number; y: number; size?: number; color?: string }) => <path transform={`translate(${x} ${y}) scale(${size})`} d="M0-10Q1.5-1.5 10 0Q1.5 1.5 0 10Q-1.5 1.5-10 0Q-1.5-1.5 0-10Z" fill={color} />
const Flower = ({ x, y, size = 1, color = '#ff9fbd' }: { x: number; y: number; size?: number; color?: string }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>{[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cy="-8" rx="6.5" ry="8.5" fill={color} transform={`rotate(${a})`} />)}<circle r="4.5" fill={GOLD} /></g>
)
const Feet = () => <><ellipse cx="128" cy="300" rx="17" ry="10" fill="#fffaf5" /><ellipse cx="172" cy="300" rx="17" ry="10" fill="#fffaf5" /><path d="M122 302v-5M129 303v-5M171 303v-5M178 302v-5" stroke="#d9b9d4" strokeWidth="2" strokeLinecap="round" /></>
const Body = ({ fill = 'fur' }: { fill?: string }) => <><path d={fluff(150, 258, 46, 44, 14, 9)} fill={url(fill)} /><Feet /></>
const Ruff = () => <path d={fluff(150, 234, 38, 17, 11, 9)} fill="#fff" />
const Tail = () => <g className="sprout-wag"><path d="M172 292C228 308 272 262 252 212C245 192 226 189 223 206C223 236 206 250 170 254Z" fill={url('tail')} /></g>
/** 垂下來的、半立的、立起來的耳朵。 */
const Flop = () => <Both><path d="M104 106C72 86 54 116 58 152C62 176 84 178 92 156C98 138 104 124 112 116Z" fill={url('fur')} /><path d="M96 114C78 106 68 126 70 148C74 160 82 158 86 146C90 132 94 122 100 118Z" fill="#ffc2d3" /></Both>
const Half = () => <Both><path d="M108 106C96 68 70 48 50 58C34 70 54 104 90 128Z" fill={url('fur')} /><path d="M100 104C90 80 72 66 59 70C54 78 68 98 92 116Z" fill="#ffc2d3" /></Both>
const Tall = ({ tip }: { tip?: string }) => <Both><path d="M112 100C104 52 82 20 62 24C44 30 52 84 90 124Z" fill={url(tip ? 'glow' : 'fur')} /><path d="M104 98C96 62 80 38 68 40C60 48 70 82 94 112Z" fill={tip ?? '#ffc2d3'} /></Both>

interface Stage {
  /** 整隻多大，以腳底為準。 */ size: number
  /** 頭往下移多少、多大。 */ head: { y: number; size: number }
  tail?: ReactNode; body?: ReactNode; ears: ReactNode; extra?: ReactNode; /** 舉起來的手。 */ wave?: ReactNode; fill?: string
  /** 圍在脖子上的、披在背後的東西放哪裡。 */ neck?: { y: number; size: number }; back?: { y: number; size: number }
  /** 坐進小窩時往上移多少。 */ lift: number
}
export const BODIES: Stage[] = [
  { size: 1.3, head: { y: 98, size: 0.92 }, ears: <Both><path d="M96 118C84 98 98 88 112 94L122 108Z" fill={url('fur')} /></Both>, neck: { y: 294, size: 0.56 }, back: { y: 254, size: 0.72 }, lift: 40 },
  { size: 1.06, head: { y: 20, size: 0.95 }, tail: <path className="sprout-wag" d={fluff(212, 266, 24, 22, 9, 11)} fill={url('tail')} />, body: <Body />, ears: <Flop />, lift: 17 },
  { size: 1.02, head: { y: 14, size: 0.97 }, tail: <path className="sprout-wag" d="M124 290C88 298 64 270 74 244C80 232 92 236 94 246C96 258 108 264 128 264Z" fill={url('tail')} />, body: <Body />, wave: <g className="sprout-wave"><path d="M182 268C206 268 226 250 232 228C234 210 214 204 206 220C202 234 194 240 178 242Z" fill="#fffdfa" stroke="#dccbe9" strokeWidth="2" /><path d="M213 224a5 5 0 1 1 10 2a5 5 0 1 1-10-2" fill="#ffb0c6" /></g>, ears: <Half />, lift: 14 },
  { size: 1, head: { y: 14, size: 1 }, tail: <Tail />, body: <><Body /><Ruff /></>, ears: <Tall />, lift: 14 },
  { size: 1, head: { y: 14, size: 1 }, tail: <><Tail /><Flower x={244} y={206} size={1.3} /><Flower x={232} y={240} size={0.9} color="#c9b4ff" /><Flower x={210} y={268} size={0.8} color="#ffc98f" /></>, body: <><Body /><Ruff /></>, ears: <Tall />, extra: <><Flower x={98} y={104} size={1.2} /><Flower x={82} y={90} size={0.8} color="#ffc98f" /><Flower x={204} y={104} size={1.2} color="#c9b4ff" /></>, lift: 14 },
  { size: 1, head: { y: 14, size: 1 }, fill: 'glow',
    tail: <><Both><path d="M160 262C214 226 240 150 218 104C206 84 186 92 188 112C188 168 168 214 138 250Z" fill={url('star')} transform="rotate(16 150 260)" opacity=".85" /></Both><Both><path d="M172 292C236 310 290 252 266 190C257 168 234 166 231 186C232 226 212 250 170 254Z" fill={url('star')} /><Star x={250} y={212} /><Star x={234} y={254} size={0.6} /><Star x={254} y={134} size={0.8} /></Both></>,
    body: <><Body fill="glow" /><Ruff /></>, ears: <Tall tip="#ffb4e0" />, extra: <><Flower x={98} y={104} size={1.2} /><Flower x={204} y={104} size={1.2} color="#c9b4ff" /><path d="M150 117l6 8-6 9-6-9Z" fill={GOLD} /></>, lift: 14 },
]

const Eye = ({ x }: { x: number }) => { const d = x < 100 ? -1 : 1; return <><ellipse cx={x} cy="94" rx="7.5" ry="9.2" fill={INK} /><path d={`M${x - 6} 95.4Q${x} 106.4 ${x + 6} 95.4Q${x} 99 ${x - 6} 95.4Z`} fill="#b98bff" /><ellipse cx={x - 2.1} cy="90.5" rx="2.7" ry="3" fill="#fff" /><circle cx={x + 2.9} cy="97.3" r="1.3" fill="#fff" /><path d={`M${x - d * 5} 86.2Q${x + d * 2} 82 ${x + d * 8} 90.8q${d * 2} 0 ${d * 3.6}-2`} fill="none" stroke={INK} strokeWidth="1.7" strokeLinecap="round" /></> }
const eyes = <g className="sprout-eyes"><Eye x={84} /><Eye x={116} /></g>
const mouth = <path d="M95.4 107.5q2.3 3 4.6 0q2.3 3 4.6 0" fill="none" stroke="#7a4358" strokeWidth="1.7" strokeLinecap="round" />
const grin = <path d="M94 106.500q6 2 12 0q-.8 7.5-6 7.500t-6-7.500Z" fill="#d9566f" />
const joy = <path d="M76 97q8-10 16 0M108 97q8-10 16 0" fill="none" stroke={INK} strokeWidth="3.4" strokeLinecap="round" />
/** 平常、開心（處理好一筆）、慶祝（全部完成）。 */
export type Mood = 'calm' | 'happy' | 'cheer'
const Cheer = () => <Both><path d="M112 262C88 254 74 230 76 206C80 190 98 192 100 206C102 226 110 236 124 240Z" fill="#fffdfa" stroke="#dccbe9" strokeWidth="2" /><circle cx="88" cy="208" r="5.5" fill="#ffb0c6" /></Both>
const FACES: Record<string, ReactNode> = {
  '': <>{eyes}{mouth}</>,
  'face-wink': <><Eye x={84} /><path d="M109 95q7-8 14 0" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />{grin}</>,
  'face-sleepy': <><path d="M77 93q7 7 14 0M109 93q7 7 14 0" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" /><circle cx="100" cy="109" r="2.6" fill="#7a4358" /><path d="M140 74h9l-9 10h9M154 58h7l-7 8h7" fill="none" stroke="#7d6bd0" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></>,
  'face-round': <>{eyes}{mouth}<g fill="#ffffff33" stroke="#8a4f2a" strokeWidth="2.6"><circle cx="84" cy="94" r="13" /><circle cx="116" cy="94" r="13" /><path d="M97 92q3-3 6 0" fill="none" /></g></>,
  'face-shades': <><path d="M66 84h68v5q0 14-15 14t-15-13h-8q0 13-15 13t-15-14Z" fill="#22282c" /><path d="M75 88l6 9M110 88l6 9" stroke="#ffffff88" strokeWidth="3" strokeLinecap="round" />{mouth}</>,
}

const HATS: Record<string, ReactNode> = {
  ...SIGNS, ...YEARS,
  'hat-straw': <><ellipse cx="100" cy="68" rx="52" ry="11" fill="#f0cd7d" /><path d="M72 66Q72 36 100 36T128 66Q100 74 72 66Z" fill="#f7dc98" /><path d="M72 58Q100 67 128 58V66Q100 74 72 66Z" fill="#d9604f" /></>,
  'hat-bow': <g transform="rotate(14 124 62)"><path d="M124 62L104 48Q98 62 104 76ZM124 62L144 48Q150 62 144 76Z" fill="#f2789f" /><circle cx="124" cy="62" r="6.5" fill="#d9557f" /></g>,
  'hat-cap': <><path d="M66 70Q66 38 100 38T134 70Q100 62 66 70Z" fill="#3d7fd0" /><path d="M112 65Q150 60 160 74Q136 78 112 71Z" fill="#2c62a8" /><circle cx="100" cy="38" r="4" fill="#2c62a8" /><circle cx="92" cy="54" r="7" fill="#fff" /></>,
  'hat-phones': <><path d="M60 92Q58 46 100 46T140 92" fill="none" stroke="#39434a" strokeWidth="7" /><rect x="50" y="80" width="17" height="28" rx="8" fill="#ef6f6c" /><rect x="133" y="80" width="17" height="28" rx="8" fill="#ef6f6c" /></>,
  'hat-beanie': <><path d="M62 68Q60 30 100 30T138 68Z" fill="#7d9be8" /><path d="M66 50q9-8 17 0t17 0 17 0 17 0" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" /><rect x="56" y="58" width="88" height="17" rx="8.5" fill="#fff" /><path d="M70 61v11M82 61v11M94 61v11M106 61v11M118 61v11M130 61v11" stroke="#d5def5" strokeWidth="3" strokeLinecap="round" /><circle cx="100" cy="26" r="12" fill="#fff" /><circle cx="96" cy="22" r="4" fill="#e6ecfb" /></>,
  'hat-wreath': <><path d="M54 74Q100 48 146 74" fill="none" stroke="#7fb873" strokeWidth="6" strokeLinecap="round" />{[[56, 73, 1], [78, 63, 1.2], [100, 59, 1.5], [122, 63, 1.2], [144, 73, 1]].map(([x, y, k], i) => <Flower key={x} x={x!} y={y!} size={k} color={i % 2 ? '#ffd3e0' : '#ff9fbd'} />)}</>,
  'hat-wizard': <><path d="M70 66Q88 44 92 10Q114 34 130 66Q100 76 70 66Z" fill="#6a4fb3" /><ellipse cx="100" cy="68" rx="46" ry="9" fill="#553c98" /><path d="M100 42l2.6 5 5.4 1-4 4 1 5.5-5-2.6-5 2.6 1-5.5-4-4 5.4-1Z" fill="#ffe08a" /></>,
  'hat-explorer': <><ellipse cx="100" cy="68" rx="54" ry="10" fill="#9c7a4c" /><path d="M70 66Q70 34 86 36Q100 42 114 36Q130 34 130 66Q100 74 70 66Z" fill="#b8935f" /><path d="M70 57Q100 66 130 57V66Q100 74 70 66Z" fill="#5d4527" /></>,
  'hat-crown': <><path d="M68 68L64 34L84 50L100 28L116 50L136 34L132 68Q100 76 68 68Z" fill="#f8cf57" stroke="#d9a520" strokeWidth="2" strokeLinejoin="round" /><circle cx="100" cy="58" r="5" fill="#e2574c" /><circle cx="80" cy="59" r="3.5" fill="#4aa3df" /><circle cx="120" cy="59" r="3.5" fill="#4aa3df" /></>,
  'hat-grad': <><path d="M74 56V70Q100 78 126 70V56Z" fill="#2b3a55" /><path d="M100 34L152 52L100 70L48 52Z" fill="#3a4d70" /><path d="M100 52L142 56V76" fill="none" stroke="#ffd45c" strokeWidth="3" /><circle cx="142" cy="79" r="4.5" fill="#ffd45c" /></>,
}


/** 圍在身上的。behind 畫在身體後面，front 在前面；脖子在 (150, 232)。 */
const WEARS: Record<string, { behind?: ReactNode; front: ReactNode }> = {
  'wear-bow': { front: <><path d="M150 243C128 226 114 234 119 248C124 260 140 254 150 243ZM150 243C172 226 186 234 181 248C176 260 160 254 150 243Z" fill="#f58fb2" /><circle cx="150" cy="243" r="7" fill="#e0709a" /></> },
  'wear-scarf': { front: <><path d="M166 240L186 238L192 282L172 285Z" fill="#6c8be0" /><path d="M170 256l19-2M172 270l19-2" stroke="#fff" strokeWidth="4" /><path d="M174 285v7M181 284v7M189 283v7" stroke="#6c8be0" strokeWidth="3" strokeLinecap="round" /><path d="M104 224Q150 246 196 224Q206 238 194 246Q150 266 106 246Q94 238 104 224Z" fill="#7d9be8" /><path d="M122 232l-3 17M141 237l-1 18M160 237l1 18M179 232l3 17" stroke="#fff" strokeWidth="4" /></> },
  'wear-sakura': { front: <><path d="M108 230Q150 254 192 230" fill="none" stroke="#f4a3bd" strokeWidth="7" strokeLinecap="round" /><path d="M146 250l-12 32 12-5 5 9 3-36ZM154 250l12 32-12-5-5 9-3-36Z" fill="#ffc4d5" /><Flower x={150} y={246} size={1.7} /></> },
  'wear-cape': {
    behind: <><path d="M106 220Q66 268 74 306Q150 324 226 306Q234 268 194 220Z" fill={url('cape')} /><path d="M74 306Q150 324 226 306" fill="none" stroke={url('gold')} strokeWidth="6" strokeLinecap="round" /><Star x={92} y={276} size={0.7} /><Star x={211} y={280} size={0.8} /><Star x={86} y={294} size={0.4} /><Star x={202} y={260} size={0.4} /></>,
    front: <><path d="M106 224Q150 250 194 224" fill="none" stroke={url('gold')} strokeWidth="6" strokeLinecap="round" /><path d="M150 230l11 13-11 16-11-16Z" fill="#ff7fb8" stroke={GOLD} strokeWidth="3" strokeLinejoin="round" /></>,
  },
}
/** 背後的，肩膀在 (150, 236)。 */
const BACKS: Record<string, ReactNode> = {
  'back-wings': <Both><path d="M118 236C86 176 44 168 26 188C38 194 36 210 50 214C48 228 64 230 68 240C84 242 100 250 118 254Z" fill={url('wing')} stroke="#9cc8f0" strokeWidth="2" /></Both>,
  'back-snow': <g stroke="#fff" strokeWidth="5" strokeLinecap="round" fill="none" opacity=".95">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <path key={a} d="M150 100V34M150 62l-14-14M150 62l14-14M150 82l-11-11M150 82l11-11" transform={`rotate(${a} 150 170)`} />)}<circle cx="150" cy="170" r="104" stroke="#8fc3f2" strokeWidth="3" /></g>,
  'back-petal': <Both><path d="M124 240C92 168 40 140 16 164C10 190 60 226 120 250Z" fill={url('petal')} /><path d="M120 246C78 226 34 234 30 256C40 278 92 276 122 258Z" fill={url('petal')} /><path d="M116 238Q74 186 32 172M114 252Q74 248 44 256" fill="none" stroke="#fff" strokeWidth="3" opacity=".8" /></Both>,
  'back-galaxy': <><circle cx="150" cy="170" r="128" fill="#5a46b8" opacity=".55" /><circle cx="150" cy="170" r="108" fill="#8a6cf0" opacity=".5" /><g fill="none" stroke={url('gold')}><ellipse cx="150" cy="176" rx="146" ry="58" strokeWidth="6" transform="rotate(-18 150 176)" /><ellipse cx="150" cy="176" rx="146" ry="58" strokeWidth="2.5" strokeDasharray="1 14" strokeLinecap="round" transform="rotate(18 150 176)" /></g>{Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * 2 * Math.PI; return <Star key={i} x={Math.round(150 + 118 * Math.cos(a))} y={Math.round(170 + 118 * Math.sin(a))} size={i % 3 ? 0.8 : 1.4} /> })}</>,
  'back-light': <Both><path d="M118 238C84 134 28 108 4 134C26 146 20 172 40 180C36 204 58 206 62 226C80 230 98 248 118 258Z" fill={url('light')} stroke="#ffe9a8" strokeWidth="3" /><path d="M112 232Q74 160 28 146M112 242Q76 196 48 186M112 250Q88 230 68 226" fill="none" stroke="#fff" strokeWidth="2.5" opacity=".85" /></Both>,
}

const pot = (fill: string, rim: string, extra?: ReactNode) => <><path d="M62 130H138L130 174Q129 180 122 180H78Q71 180 70 174Z" fill={fill} /><rect x="56" y="120" width="88" height="16" rx="6" fill={rim} />{extra}</>
const POTS: Record<string, ReactNode> = {
  'pot-mug': <><path d="M136 134h10a14 14 0 0 1 0 30h-12" fill="none" stroke="#f3f0e8" strokeWidth="8" /><path d="M60 122H140V168Q140 180 128 180H72Q60 180 60 168Z" fill="#fbf8f1" stroke="#e4ddcd" strokeWidth="2" /><path d="M60 146H140V158H60Z" fill="#7fb7c9" /></>,
  'pot-cat': pot('#f0b56a', '#f6c684', <><path d="M60 122L64 104L80 120ZM140 122L136 104L120 120Z" fill="#f6c684" /><g stroke={INK} strokeWidth="2.4" strokeLinecap="round" fill="none"><path d="M88 152v3M112 152v3M96 160q4 4 4 0q0 4 4 0M72 156l-9-2M72 162l-9 2M128 156l9-2M128 162l9 2" /></g><path d="M97 157h6l-3 3Z" fill="#e0737d" /></>),
  'pot-pixel': <><path d="M56 120h88v16h-8v28h-8v16H72v-16h-8v-28h-8Z" fill="#6c7bd9" /><path d="M56 120h88v8H56Z" fill="#8f9cf0" /><path d="M80 144h8v8h-8zM112 144h8v8h-8zM88 152h24v8H88zM88 160h8v8h-8zM104 160h8v8h-8z" fill="#ffe08a" /></>,
  'pot-star': pot('#3b3f77', '#555aa3', <g fill="#ffe08a"><path d="M100 144l3.5 7 7.5 1-5.5 5 1.5 8-7-4-7 4 1.5-8-5.5-5 7.5-1Z" /><circle cx="78" cy="148" r="2" /><circle cx="122" cy="166" r="2" /><circle cx="124" cy="146" r="1.6" /><circle cx="82" cy="168" r="1.6" /></g>),
  'pot-rocket': <><path d="M88 176h24l-5 16-7-6-7 6Z" fill="#ffb347" /><path d="M66 146l-14 28 20-6ZM134 146l14 28-20-6Z" fill="#e2574c" /><path d="M62 126Q64 168 80 180H120Q136 168 138 126Z" fill="#eef2f6" /><rect x="56" y="118" width="88" height="14" rx="7" fill="#e2574c" /><circle cx="100" cy="154" r="11" fill="#7cc4e8" stroke="#8a97a6" strokeWidth="4" /></>,
  'pot-gold': pot('#e8b32c', '#f8cf57', <><path d="M74 140l4 32" stroke="#fff3c4" strokeWidth="6" strokeLinecap="round" opacity=".8" /><path d="M100 146l9 10-9 13-9-13Z" fill="#d9536f" /><path d="M91 156h18" stroke="#ffd6de" strokeWidth="1.5" /></>),
}

const FRIENDS: Record<string, ReactNode> = {
  'friend-puff': <g transform="translate(164 158)"><circle cx="-15" cy="-17" r="7" fill="#ffd9e6" /><circle cx="15" cy="-17" r="7" fill="#ffd9e6" /><circle cx="-15" cy="-17" r="3.5" fill="#ff9dbb" /><circle cx="15" cy="-17" r="3.5" fill="#ff9dbb" /><path d={fluff(0, 0, 23, 20, 12, 5)} fill="#ffd9e6" /><ellipse cx="-9" cy="-1" rx="3.6" ry="4.4" fill={INK} /><ellipse cx="9" cy="-1" rx="3.6" ry="4.4" fill={INK} /><circle cx="-10" cy="-3" r="1.4" fill="#fff" /><circle cx="8" cy="-3" r="1.4" fill="#fff" /><path d="M-3 6q1.5 2 3 0q1.5 2 3 0" fill="none" stroke="#7a4358" strokeWidth="1.5" strokeLinecap="round" /><g fill="#ff8fa8" opacity=".55"><ellipse cx="-16" cy="6" rx="4" ry="2.5" /><ellipse cx="16" cy="6" rx="4" ry="2.5" /></g><g fill="#fff6fa"><ellipse cx="-8" cy="20" rx="6" ry="3.5" /><ellipse cx="8" cy="20" rx="6" ry="3.5" /></g></g>,
  'friend-bee': <g transform="translate(160 104)"><ellipse cx="-4" cy="-13" rx="7" ry="11" fill="#dff1fb" transform="rotate(-20)" /><ellipse cx="7" cy="-13" rx="7" ry="11" fill="#eef8fd" transform="rotate(20)" /><ellipse rx="16" ry="12" fill="#ffd045" /><path d="M-3-12v24M5-11v22" stroke={INK} strokeWidth="5" /><circle cx="-10" cy="-2" r="2" fill={INK} /></g>,
  'friend-snail': <g transform="translate(166 168)"><path d="M-22 12Q-26-8-18-10Q-10-10-12 4H18Q22 12 16 12Z" fill="#f2d5a7" /><circle cx="4" cy="-4" r="14" fill="#c98a5e" /><path d="M4-4m-7 0a7 7 0 1 1 7 7a4 4 0 1 1 0-8" fill="none" stroke="#8d5a37" strokeWidth="3" strokeLinecap="round" /><path d="M-20-9l-4-9M-15-9l1-9" stroke="#f2d5a7" strokeWidth="3" strokeLinecap="round" /><circle cx="-24" cy="-19" r="2.4" fill={INK} /><circle cx="-14" cy="-19" r="2.4" fill={INK} /></g>,
  'friend-cat': <g transform="translate(165 158)"><path d="M14 18Q30 14 24-4" fill="none" stroke="#5b6470" strokeWidth="6" strokeLinecap="round" /><path d="M-14 22Q-18-2 0-4T16 22Z" fill="#6d7784" /><path d="M-17-14L-15-32L-4-24H4L15-32L17-14Q14 0 0 0T-17-14Z" fill="#6d7784" /><circle cx="-7" cy="-14" r="2.6" fill="#ffe08a" /><circle cx="7" cy="-14" r="2.6" fill="#ffe08a" /><path d="M-2-9h4l-2 2.500Z" fill="#f2a0ac" /><ellipse cx="0" cy="14" rx="7" ry="8" fill="#e9edf1" /></g>,
  'friend-robot': <g transform="translate(166 156)"><path d="M0-30v-8" stroke="#7d8b99" strokeWidth="3" /><circle cx="0" cy="-39" r="4" fill="#ef6f6c" /><rect x="-18" y="-31" width="36" height="26" rx="7" fill="#b9c6d2" /><rect x="-13" y="-25" width="26" height="13" rx="5" fill="#26323c" /><circle cx="-5" cy="-18.5" r="3" fill="#6ff0d0" /><circle cx="5" cy="-18.5" r="3" fill="#6ff0d0" /><rect x="-13" y="-3" width="26" height="20" rx="5" fill="#9fb0bf" /><circle cx="0" cy="7" r="4" fill="#ffd45c" /><path d="M-7 17v7M7 17v7M-14 2l-6 8M14 2l6 8" stroke="#7d8b99" strokeWidth="5" strokeLinecap="round" /></g>,
  'friend-owl': <g transform="translate(166 156)"><path d="M-18-22L-14-34L-4-28H4L14-34L18-22V8Q18 24 0 24T-18 8Z" fill="#a9744a" /><ellipse cx="0" cy="8" rx="11" ry="13" fill="#e8c9a0" /><circle cx="-8" cy="-14" r="8.5" fill="#fff" /><circle cx="8" cy="-14" r="8.5" fill="#fff" /><circle cx="-7" cy="-14" r="4" fill={INK} /><circle cx="7" cy="-14" r="4" fill={INK} /><path d="M-3-8h6l-3 6Z" fill="#f5a83b" /><g transform="translate(-19 10)"><circle r="8" fill="#cfeaf7cc" stroke="#5d4527" strokeWidth="3" /><path d="M-5 6l-8 9" stroke="#5d4527" strokeWidth="4" strokeLinecap="round" /></g></g>,
}

const star = (x: number, y: number, r = 1.8) => <circle key={`${x} ${y}`} cx={x} cy={y} r={r} />
const SCENES: Record<string, ReactNode> = {
  '': <><rect width="200" height="200" fill="#c3b5ee" /><circle cx="100" cy="98" r="80" fill="#dcd2fa" /><path d="M0 172Q100 160 200 172V200H0Z" fill="#ab9ae0" /></>,
  'scene-sea': <><rect width="200" height="200" fill="#bfe6f5" /><circle cx="160" cy="36" r="17" fill="#ffdf6b" /><path d="M0 118q17-9 34 0t34 0 34 0 34 0 34 0 34 0V200H0Z" fill="#5cb8d6" /><path d="M0 134q17-7 34 0t34 0 34 0 34 0 34 0 34 0" fill="none" stroke="#dff5fb" strokeWidth="3" /><path d="M0 164Q100 146 200 164V200H0Z" fill="#f6e2b0" /></>,
  'scene-night': <><rect width="200" height="200" fill="#28315c" /><path d="M172 14a20 20 0 1 0 22 27a16 16 0 0 1-22-27Z" fill="#ffe9a3" /><g fill="#fff">{[[24, 30], [52, 18], [84, 34, 1.2], [118, 16], [30, 78, 1.2], [178, 84], [14, 112, 1.2], [186, 24, 1.2], [44, 54, 1.2]].map(([x, y, r]) => star(x!, y!, r))}</g><path d="M0 166Q60 146 110 162T200 158V200H0Z" fill="#1b2244" /></>,
  'scene-camp': <><rect width="200" height="200" fill="#ffd9a8" /><path d="M0 120L36 72L66 110L108 58L150 108L172 84L200 116V200H0Z" fill="#7fa88b" /><path d="M0 158Q100 142 200 158V200H0Z" fill="#54805f" /><path d="M6 170L34 112L62 170Z" fill="#ef7d57" /><path d="M24 170L34 134L44 170Z" fill="#7a3b26" /></>,
  'scene-game': <><rect width="200" height="200" fill="#241f3d" /><g stroke="#ff5fa2" strokeWidth="1.5" opacity=".7"><path d="M0 150H200M0 162H200M0 178H200M100 150V200M70 150L40 200M130 150L160 200M40 150L-20 200M160 150L220 200" /></g><g fill="#58e6d9"><path d="M20 30h8v8h8v8h-8v8h-8v-8h-8v-8h8zM168 40h8v8h-8zM180 52h8v8h-8z" /></g><g fill="#ffd45c"><path d="M150 18h16v4h4v16h-4v4h-16v-4h-4V22h4z" /></g><path d="M156 24h4v12h-4z" fill="#b98512" /></>,
  'scene-snow': <><rect width="200" height="200" fill="#b9d6f2" /><path d="M0 128L42 74L76 116L122 62L200 134V200H0Z" fill="#dcebfa" /><path d="M42 74l-14 18 10-3 6 6 7-7 7 2ZM122 62l-16 19 11-3 6 7 8-8 11 3Z" fill="#fff" /><path d="M0 164Q100 146 200 164V200H0Z" fill="#fff" /><path d="M22 168l12-34 12 34ZM168 170l10-28 10 28Z" fill="#6fa88f" /><path d="M27 154q7 4 14 0l-7-20ZM172 158q6 3 12 0l-6-16Z" fill="#fff" /><g fill="#fff">{[[18, 26, 3], [52, 44, 2], [86, 20, 2.4], [148, 28, 3], [182, 56, 2.4], [14, 92, 2], [188, 104, 3], [70, 70, 2]].map(([x, y, r]) => star(x!, y!, r))}</g></>,
  'scene-sakura': <><rect width="200" height="200" fill="#fde3ec" /><circle cx="100" cy="96" r="78" fill="#fff2f6" /><path d="M-4 200Q14 130 4 60M4 100Q30 74 60 34" fill="none" stroke="#9a6a5c" strokeWidth="9" strokeLinecap="round" /><g fill="#f9b3c8"><circle cx="6" cy="34" r="30" /><circle cx="44" cy="20" r="26" /><circle cx="78" cy="10" r="19" /><circle cx="22" cy="68" r="17" /></g><g fill="#ffd0de"><circle cx="0" cy="22" r="19" /><circle cx="38" cy="10" r="17" /><circle cx="18" cy="56" r="10" /></g><path d="M0 172Q100 160 200 172V200H0Z" fill="#c9e3b4" /><g fill="#f59ab6">{[[122, 34], [160, 62], [142, 20], [184, 110], [18, 128], [176, 30], [170, 184], [30, 186]].map(([x, y]) => <ellipse key={x} cx={x} cy={y} rx="4" ry="2.4" transform={`rotate(${x! * 7} ${x} ${y})`} />)}</g></>,
  'scene-lantern': <><rect width="200" height="200" fill="#5b1f3d" /><circle cx="100" cy="98" r="82" fill="#7d2c48" /><path d="M0 26Q50 48 100 28T200 24" fill="none" stroke="#f2c14e" strokeWidth="2" />{[[22, 34, 1], [58, 38, 0.8], [146, 26, 0.8], [180, 24, 1]].map(([x, y, k]) => <g key={x} transform={`translate(${x} ${y}) scale(${k})`}><path d="M0 0v8M0 38v12" stroke="#f2c14e" strokeWidth="2.5" /><ellipse cy="23" rx="17" ry="15" fill="#f0524b" /><path d="M-7 9q-6 14 0 28M7 9q6 14 0 28" fill="none" stroke="#ffb08a" strokeWidth="1.8" /><path d="M-8 8H8M-8 38H8" stroke="#ffd45c" strokeWidth="4" strokeLinecap="round" /></g>)}<path d="M0 172Q100 160 200 172V200H0Z" fill="#3e1430" /><g fill="#ffe08a">{[[30, 118], [168, 112], [14, 146], [186, 142], [84, 16], [118, 14]].map(([x, y]) => star(x!, y!))}</g></>,
  'scene-rainbow': <><rect width="200" height="200" fill="#d5effb" /><g fill="none" strokeWidth="9">{['#f28b82', '#fbbc62', '#fde37a', '#9ed99b', '#8bc4ee', '#c0a6ec'].map((c, i) => <circle key={c} cx="100" cy="132" r={118 - i * 9} stroke={c} />)}</g><path d="M0 160Q100 140 200 160V200H0Z" fill="#a9dba0" /><g fill="#fff"><circle cx="18" cy="140" r="15" /><circle cx="36" cy="146" r="12" /><circle cx="182" cy="140" r="15" /><circle cx="164" cy="146" r="12" /></g></>,
}

/** 耳機跟著臉，其他的戴在頭頂。 */
const HEADPHONES = 'hat-phones'
const FACE = 'translate(150 154) scale(1.74) translate(-100 -92)', TOP = 'translate(150 110) scale(1.42) translate(-100 -66)'
const about = (x: number, y: number, size: number, toY = y) => `translate(${x} ${toY}) scale(${size}) translate(${-x} ${-y})`
const GLORY = new Set(SKINS.filter(isGlory).map((k) => k.id))
/** label 給看不到圖的人聽；旁邊已經有文字時不用寫。ahead 是還沒長到，只看得到影子；mood 換了會跳一下。 */
export function SproutArt({ worn, stage, label, ahead, mood = 'calm' }: { worn: Worn; stage: number; label?: string; ahead?: boolean; mood?: Mood }) {
  const s = BODIES[stage] ?? BODIES[0]!, { neck = { y: 232, size: 1 }, back = { y: 236, size: 1 } } = s
  const wear = WEARS[worn.wear ?? ''], nest = POTS[worn.pot ?? '']
  /** 靠任務得到的戴愈多，周圍的光愈亮。 */
  const glory = Object.values(worn).filter((id) => GLORY.has(id)).length
  return (
    <svg className="sprout-art" viewBox="0 0 200 200" role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label} data-ahead={ahead || undefined} data-mood={mood}>
      <Defs />
      {SCENES[worn.scene ?? ''] ?? SCENES['']}
      {glory > 2 && <g fill="none" stroke={GOLD}><circle cx="100" cy="98" r="86" strokeWidth="1.5" opacity=".8" /><circle cx="100" cy="98" r="92" strokeWidth="2.5" strokeDasharray="1 10" strokeLinecap="round" /></g>}
      <ellipse cx="100" cy="181" rx={nest ? 46 : 42} ry="5" fill="#2b1d4a" opacity=".16" />
      <g className="sprout-top">
        <g transform={`translate(0 ${nest ? -s.lift : 0}) ${BEAST}`}><g transform={about(150, 308, s.size)}>
          {worn.back && <g transform={about(150, 236, back.size, back.y)}>{BACKS[worn.back]}</g>}
          {s.tail}
          {wear?.behind && <g transform={about(150, 236, back.size, back.y)}>{wear.behind}</g>}
          {s.body}
          {s.body && <g transform={about(150, 232, neck.size, neck.y)}>{wear?.front}</g>}
          <g transform={about(150, 154, s.head.size, 154 + s.head.y)}>
            {s.ears}
            <path d={fluff(150, 154, 66, 56, 18, 9)} fill={url(s.fill ?? 'fur')} />
            <g fill="#ff8fa8" opacity=".5"><ellipse cx="103" cy="176" rx="11" ry="6.5" /><ellipse cx="197" cy="176" rx="11" ry="6.5" /></g>
            <path d="M144 172h12l-6 6Z" fill="#f07f9c" />
            <g transform={FACE}>{mood !== 'calm' && worn.face !== 'face-shades' ? <>{joy}{grin}</> : FACES[worn.face ?? ''] ?? FACES['']}</g>
            {(!worn.hat || worn.hat === HEADPHONES) && s.extra}
            {worn.hat && <g transform={worn.hat === HEADPHONES ? FACE : TOP}>{HATS[worn.hat]}</g>}
          </g>
          {mood === 'cheer' && s.body && !nest ? <Cheer /> : !nest && s.wave}
          {!s.body && <><Feet /><g transform={about(150, 232, neck.size, neck.y)}>{wear?.front}</g></>}
        </g></g>
      </g>
      {nest && <><g transform="translate(100 180) scale(.85) translate(-100 -180)">{nest}</g><g fill="#fffaf5" stroke="#e3d3ea" strokeWidth="1"><ellipse cx="82" cy="130" rx="8" ry="6" /><ellipse cx="118" cy="130" rx="8" ry="6" /></g></>}
      {worn.friend && FRIENDS[worn.friend]}
      {glory > 0 && <g className="sprout-shine"><Star x={22} y={34} size={0.9} /><Star x={180} y={26} size={0.7} />{glory > 1 && <><Star x={186} y={78} size={0.5} /><Star x={14} y={88} size={0.6} /></>}{glory > 2 && <><Star x={40} y={14} size={0.5} /><Star x={160} y={12} size={0.5} /><Star x={20} y={140} size={0.6} /></>}</g>}
    </svg>
  )
}
/** 每一個造型都有圖。 */
export const DRAWN = [POTS, HATS, FACES, WEARS, BACKS, FRIENDS, SCENES].flatMap((x) => Object.keys(x)).filter(Boolean)
