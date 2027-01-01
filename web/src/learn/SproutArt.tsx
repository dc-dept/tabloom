import { useId, type ReactNode } from 'react'
import { beast, cloth, cub, type Cloth } from './beast.ts'
import { CLOTH_OF, SIGNS, YEARS } from './signs.tsx'
import { BALLOON, WORLDS } from './world.tsx'
import { LEAVES, PLACES, TASTE_CLOTH, TASTES } from './seasons.tsx'
import { isGlory, SKINS, type Worn } from '../../../shared/learn/sprout.ts'

// 絨絨獸：身體在 beast.ts，這裡是造型與怎麼疊在一起。都是自己畫的 SVG，畫布是 200 × 200。顏色不跟著深色模式變，像一張貼紙。
// 背後與身上的造型用比較細的格子畫（300 × 300），再換算到每一階的身體；帽子畫在自己的格子（頭頂在 100, 66）；小窩、朋友與背景直接照畫布。
const INK = '#3a2b45', GOLD = '#ffe08a'
const COLORS: Record<string, [string, string]> = {
  cape: ['#7a65dc', '#2f2a78'], gold: ['#fff2b8', '#e9a93a'], wing: ['#ffffff', '#b9dcff'], light: ['#fff3c4', '#ff9ed2'], petal: ['#fff1f5', '#ff9dbb'],
}
const url = (id: string) => `url(#beast-${id})`
const Defs = () => <defs>{Object.entries(COLORS).map(([id, [from, to]]) => <linearGradient key={id} id={`beast-${id}`} x1="0" y1="0" x2=".25" y2="1"><stop offset="0" stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient>)}</defs>
/** beast.ts 畫好的零件，內容都是程式裡的常數。 */
const Part = ({ art, at }: { art: string; at?: string }) => art ? <g transform={at} dangerouslySetInnerHTML={{ __html: art }} /> : null

const Both = ({ children }: { children: ReactNode }) => <>{children}<g transform="matrix(-1 0 0 1 300 0)">{children}</g></>
const Star = ({ x, y, size = 1, color = '#fff6c9' }: { x: number; y: number; size?: number; color?: string }) => <path transform={`translate(${x} ${y}) scale(${size})`} d="M0-10Q1.5-1.5 10 0Q1.5 1.5 0 10Q-1.5 1.5-10 0Q-1.5-1.5 0-10Z" fill={color} />
const Flower = ({ x, y, size = 1, color = '#ff9fbd' }: { x: number; y: number; size?: number; color?: string }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>{[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cy="-8" rx="6.5" ry="8.5" fill={color} transform={`rotate(${a})`} />)}<circle r="4.5" fill={GOLD} /></g>
)
/** 平常、開心（處理好一筆）、慶祝（全部完成）。 */
export type Mood = 'calm' | 'happy' | 'cheer'
const FACES = { 'face-wink': 'wink', 'face-sleepy': 'doze', 'face-round': null, 'face-shades': 'shades' } as const

const HATS: Record<string, ReactNode> = {
  ...SIGNS, ...YEARS, ...TASTES,
  'hat-straw': <><ellipse cx="100" cy="68" rx="52" ry="11" fill="#f0cd7d" /><path d="M72 66Q72 36 100 36T128 66Q100 74 72 66Z" fill="#f7dc98" /><path d="M72 58Q100 67 128 58V66Q100 74 72 66Z" fill="#d9604f" /></>,
  'hat-bow': <g transform="rotate(14 124 62)"><path d="M124 62L104 48Q98 62 104 76ZM124 62L144 48Q150 62 144 76Z" fill="#f2789f" /><circle cx="124" cy="62" r="6.5" fill="#d9557f" /></g>,
  'hat-cap': <><path d="M66 70Q66 38 100 38T134 70Q100 62 66 70Z" fill="#3d7fd0" /><path d="M112 65Q150 60 160 74Q136 78 112 71Z" fill="#2c62a8" /><circle cx="100" cy="38" r="4" fill="#2c62a8" /><circle cx="92" cy="54" r="7" fill="#fff" /></>,
  'hat-phones': <><path d="M60 92Q58 46 100 46T140 92" fill="none" stroke="#39434a" strokeWidth="7" /><rect x="50" y="80" width="17" height="28" rx="8" fill="#ef6f6c" /><rect x="133" y="80" width="17" height="28" rx="8" fill="#ef6f6c" /></>,
  'hat-beanie': <><path d="M62 68Q60 30 100 30T138 68Z" fill="#7d9be8" /><path d="M66 50q9-8 17 0t17 0 17 0 17 0" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" /><rect x="56" y="58" width="88" height="17" rx="8.5" fill="#fff" /><path d="M70 61v11M82 61v11M94 61v11M106 61v11M118 61v11M130 61v11" stroke="#d5def5" strokeWidth="3" strokeLinecap="round" /><circle cx="100" cy="26" r="12" fill="#fff" /><circle cx="96" cy="22" r="4" fill="#e6ecfb" /></>,
  'hat-wreath': <><path d="M54 74Q100 48 146 74" fill="none" stroke="#7fb873" strokeWidth="6" strokeLinecap="round" />{[[56, 73, 1], [78, 63, 1.2], [100, 59, 1.5], [122, 63, 1.2], [144, 73, 1]].map(([x, y, k], i) => <Flower key={x} x={x!} y={y!} size={k} color={i % 2 ? '#ffd3e0' : '#ff9fbd'} />)}</>,
  'hat-wizard': <><path d="M70 66Q88 44 92 10Q114 34 130 66Q100 76 70 66Z" fill="#6a4fb3" /><ellipse cx="100" cy="68" rx="46" ry="9" fill="#553c98" /><path d="M100 42l2.6 5 5.4 1-4 4 1 5.5-5-2.6-5 2.6 1-5.5-4-4 5.4-1Z" fill="#ffe08a" /></>,
  'hat-explorer': <><ellipse cx="100" cy="68" rx="54" ry="10" fill="#9c7a4c" /><path d="M70 66Q70 34 86 36Q100 42 114 36Q130 34 130 66Q100 74 70 66Z" fill="#b8935f" /><path d="M70 57Q100 66 130 57V66Q100 74 70 66Z" fill="#5d4527" /></>,
  'hat-idea': <g transform="translate(100 60) scale(.86) translate(-100 -60)"><path d="M58 76Q100 50 142 76" fill="none" stroke="#1c5546" strokeWidth="6" strokeLinecap="round" /><path d="M100 58V48" stroke="#1c5546" strokeWidth="5" /><g stroke="#f0b429" strokeWidth="4" strokeLinecap="round"><path d="M100-14v-8M129-2l6-6M71-2l-6-6M141 24h8M59 24h-8" /></g><path d="M100-6C81-6 71 8 74 23C76 33 86 36 87 44H113C114 36 124 33 126 23C129 8 119-6 100-6Z" fill="#ffe08a" stroke="#e9a93a" strokeWidth="2.5" /><path d="M92 43L89 24L96 30L100 22L104 30L111 24L108 43" fill="none" stroke="#e8782a" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /><rect x="87" y="43" width="26" height="12" rx="4" fill="#2f7062" /><path d="M88 49h24" stroke="#93cdb8" strokeWidth="2" /></g>,
  'hat-grad': <><path d="M74 56V70Q100 78 126 70V56Z" fill="#2b3a55" /><path d="M100 34L152 52L100 70L48 52Z" fill="#3a4d70" /><path d="M100 52L142 56V76" fill="none" stroke="#ffd45c" strokeWidth="3" /><circle cx="142" cy="79" r="4.5" fill="#ffd45c" /></>,
}
/** 用牠自己的毛線做的，畫在 beast.ts。 */
const YARN = { 'hat-crown': 'crown', 'hat-goat': 'goat', 'hat-leo': 'leo' } as const
const isYarn = (id = ''): id is keyof typeof YARN => id in YARN

/** 圍在身上的。behind 畫在身體後面，front 在前面；脖子在 (150, 232)。 */
const WEARS: Record<string, { behind?: ReactNode; front: ReactNode }> = {
  'wear-bow': { front: <><path d="M150 243C128 226 114 234 119 248C124 260 140 254 150 243ZM150 243C172 226 186 234 181 248C176 260 160 254 150 243Z" fill="#f58fb2" /><circle cx="150" cy="243" r="7" fill="#e0709a" /></> },
  'wear-scarf': { front: <><path d="M166 240L186 238L192 282L172 285Z" fill="#6c8be0" /><path d="M170 256l19-2M172 270l19-2" stroke="#fff" strokeWidth="4" /><path d="M174 285v7M181 284v7M189 283v7" stroke="#6c8be0" strokeWidth="3" strokeLinecap="round" /><path d="M104 224Q150 246 196 224Q206 238 194 246Q150 266 106 246Q94 238 104 224Z" fill="#7d9be8" /><path d="M122 232l-3 17M141 237l-1 18M160 237l1 18M179 232l3 17" stroke="#fff" strokeWidth="4" /></> },
  'wear-sakura': { front: <><path d="M108 230Q150 254 192 230" fill="none" stroke="#f4a3bd" strokeWidth="7" strokeLinecap="round" /><path d="M146 250l-12 32 12-5 5 9 3-36ZM154 250l12 32-12-5-5 9-3-36Z" fill="#ffc4d5" /><Flower x={150} y={246} size={1.7} /></> },
  'wear-cape': {
    behind: <><path d="M106 220Q66 268 74 306Q150 324 226 306Q234 268 194 220Z" fill={url('cape')} /><path d="M74 306Q150 324 226 306" fill="none" stroke={url('gold')} strokeWidth="6" strokeLinecap="round" /><Star x={92} y={276} size={0.7} /><Star x={211} y={280} size={0.8} /><Star x={86} y={294} size={0.4} /><Star x={202} y={260} size={0.4} /></>,
    front: <><path d="M106 224Q150 250 194 224" fill="none" stroke={url('gold')} strokeWidth="6" strokeLinecap="round" /><path d="M150 230l11 13-11 16-11-16Z" fill="#ff7fb8" stroke={GOLD} strokeWidth="3" strokeLinejoin="round" /></>,
  },
  // 一人一片布，用同一條線縫起來。
  'wear-team': {
    behind: <path d="M106 220Q48 262 40 304Q150 326 260 304Q252 262 194 220Z" fill="#f3c66b" stroke="#e8782a" strokeWidth="5" strokeLinejoin="round" />,
    front: <><path d="M106 222L74 258Q89 280 104 270L124 230Z" fill="#e8782a" /><path d="M124 230L104 270Q119 289 135 276L141 234Z" fill="#fff1da" /><path d="M141 234L135 276Q150 292 165 276L159 234Z" fill="#1c5546" /><path d="M159 234L165 276Q180 289 196 270L176 230Z" fill="#f3c66b" /><path d="M176 230L196 270Q211 280 226 258L194 222Z" fill="#e8782a" /><path d="M124 230L104 270M141 234L135 276M159 234L165 276M176 230L196 270" stroke="#58a890" strokeWidth="3" strokeDasharray="5 5" strokeLinecap="round" /><path d="M74 258Q89 280 104 270Q119 289 135 276Q150 292 165 276Q180 289 196 270Q211 280 226 258" fill="none" stroke="#1c5546" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /><path d="M106 223Q150 247 194 223" fill="none" stroke="#1c5546" strokeWidth="7" strokeLinecap="round" /><circle cx="150" cy="240" r="12" fill="#e8782a" stroke="#fff1da" strokeWidth="2" /><path d="M141 237q9-7 18 1M141 244q9-7 18 1" fill="none" stroke="#fff1da" strokeWidth="2.4" strokeLinecap="round" /></>,
  },
}
/** 背後的，肩膀在 (150, 236)。 */
const BACKS: Record<string, ReactNode> = {
  'back-balloon': BALLOON, 'back-maple': LEAVES,
  'back-wings': <Both><path d="M118 236C86 176 44 168 26 188C38 194 36 210 50 214C48 228 64 230 68 240C84 242 100 250 118 254Z" fill={url('wing')} stroke="#9cc8f0" strokeWidth="2" /></Both>,
  'back-snow': <g stroke="#b9def8" strokeWidth="5" strokeLinecap="round" fill="none">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <path key={a} d="M150 100V34M150 62l-14-14M150 62l14-14M150 82l-11-11M150 82l11-11" transform={`rotate(${a} 150 170)`} />)}<circle cx="150" cy="170" r="104" stroke="#8fc3f2" strokeWidth="3" /></g>,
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
  'friend-bee': <g transform="translate(160 104)"><ellipse cx="-4" cy="-13" rx="7" ry="11" fill="#dff1fb" transform="rotate(-20)" /><ellipse cx="7" cy="-13" rx="7" ry="11" fill="#eef8fd" transform="rotate(20)" /><ellipse rx="16" ry="12" fill="#ffd045" /><path d="M-3-12v24M5-11v22" stroke={INK} strokeWidth="5" /><circle cx="-10" cy="-2" r="2" fill={INK} /></g>,
  'friend-snail': <g transform="translate(166 168)"><path d="M-22 12Q-26-8-18-10Q-10-10-12 4H18Q22 12 16 12Z" fill="#f2d5a7" /><circle cx="4" cy="-4" r="14" fill="#c98a5e" /><path d="M4-4m-7 0a7 7 0 1 1 7 7a4 4 0 1 1 0-8" fill="none" stroke="#8d5a37" strokeWidth="3" strokeLinecap="round" /><path d="M-20-9l-4-9M-15-9l1-9" stroke="#f2d5a7" strokeWidth="3" strokeLinecap="round" /><circle cx="-24" cy="-19" r="2.4" fill={INK} /><circle cx="-14" cy="-19" r="2.4" fill={INK} /></g>,
  'friend-cat': <g transform="translate(165 158)"><path d="M14 18Q30 14 24-4" fill="none" stroke="#5b6470" strokeWidth="6" strokeLinecap="round" /><path d="M-14 22Q-18-2 0-4T16 22Z" fill="#6d7784" /><path d="M-17-14L-15-32L-4-24H4L15-32L17-14Q14 0 0 0T-17-14Z" fill="#6d7784" /><circle cx="-7" cy="-14" r="2.6" fill="#ffe08a" /><circle cx="7" cy="-14" r="2.6" fill="#ffe08a" /><path d="M-2-9h4l-2 2.500Z" fill="#f2a0ac" /><ellipse cx="0" cy="14" rx="7" ry="8" fill="#e9edf1" /></g>,
  'friend-robot': <g transform="translate(166 156)"><path d="M0-30v-8" stroke="#7d8b99" strokeWidth="3" /><circle cx="0" cy="-39" r="4" fill="#ef6f6c" /><rect x="-18" y="-31" width="36" height="26" rx="7" fill="#b9c6d2" /><rect x="-13" y="-25" width="26" height="13" rx="5" fill="#26323c" /><circle cx="-5" cy="-18.5" r="3" fill="#6ff0d0" /><circle cx="5" cy="-18.5" r="3" fill="#6ff0d0" /><rect x="-13" y="-3" width="26" height="20" rx="5" fill="#9fb0bf" /><circle cx="0" cy="7" r="4" fill="#ffd45c" /><path d="M-7 17v7M7 17v7M-14 2l-6 8M14 2l6 8" stroke="#7d8b99" strokeWidth="5" strokeLinecap="round" /></g>,
  'friend-owl': <g transform="translate(166 156)"><path d="M-18-22L-14-34L-4-28H4L14-34L18-22V8Q18 24 0 24T-18 8Z" fill="#a9744a" /><ellipse cx="0" cy="8" rx="11" ry="13" fill="#e8c9a0" /><circle cx="-8" cy="-14" r="8.5" fill="#fff" /><circle cx="8" cy="-14" r="8.5" fill="#fff" /><circle cx="-7" cy="-14" r="4" fill={INK} /><circle cx="7" cy="-14" r="4" fill={INK} /><path d="M-3-8h6l-3 6Z" fill="#f5a83b" /><g transform="translate(-19 10)"><circle r="8" fill="#cfeaf7cc" stroke="#5d4527" strokeWidth="3" /><path d="M-5 6l-8 9" stroke="#5d4527" strokeWidth="4" strokeLinecap="round" /></g></g>,
}

const star = (x: number, y: number, r = 1.8) => <circle key={`${x} ${y}`} cx={x} cy={y} r={r} />
const SCENES: Record<string, ReactNode> = {
  '': <><rect width="200" height="200" fill="#f3e4cd" /><circle cx="100" cy="98" r="80" fill="#fff9ee" /><path d="M0 170Q100 159 200 170V200H0Z" fill="#e3caa4" /></>,
  'scene-sea': <><rect width="200" height="200" fill="#bfe6f5" /><circle cx="160" cy="36" r="17" fill="#ffdf6b" /><path d="M0 118q17-9 34 0t34 0 34 0 34 0 34 0 34 0V200H0Z" fill="#5cb8d6" /><path d="M0 134q17-7 34 0t34 0 34 0 34 0 34 0 34 0" fill="none" stroke="#dff5fb" strokeWidth="3" /><path d="M0 164Q100 146 200 164V200H0Z" fill="#f6e2b0" /></>,
  'scene-night': <><rect width="200" height="200" fill="#28315c" /><path d="M172 14a20 20 0 1 0 22 27a16 16 0 0 1-22-27Z" fill="#ffe9a3" /><g fill="#fff">{[[24, 30], [52, 18], [84, 34, 1.2], [118, 16], [30, 78, 1.2], [178, 84], [14, 112, 1.2], [186, 24, 1.2], [44, 54, 1.2]].map(([x, y, r]) => star(x!, y!, r))}</g><path d="M0 166Q60 146 110 162T200 158V200H0Z" fill="#1b2244" /></>,
  'scene-camp': <><rect width="200" height="200" fill="#ffd9a8" /><path d="M0 120L36 72L66 110L108 58L150 108L172 84L200 116V200H0Z" fill="#7fa88b" /><path d="M0 158Q100 142 200 158V200H0Z" fill="#54805f" /><path d="M6 170L34 112L62 170Z" fill="#ef7d57" /><path d="M24 170L34 134L44 170Z" fill="#7a3b26" /></>,
  'scene-game': <><rect width="200" height="200" fill="#241f3d" /><g stroke="#ff5fa2" strokeWidth="1.5" opacity=".7"><path d="M0 150H200M0 162H200M0 178H200M100 150V200M70 150L40 200M130 150L160 200M40 150L-20 200M160 150L220 200" /></g><g fill="#58e6d9"><path d="M20 30h8v8h8v8h-8v8h-8v-8h-8v-8h8zM168 40h8v8h-8zM180 52h8v8h-8z" /></g><g fill="#ffd45c"><path d="M150 18h16v4h4v16h-4v4h-16v-4h-4V22h4z" /></g><path d="M156 24h4v12h-4z" fill="#b98512" /></>,
  'scene-snow': <><rect width="200" height="200" fill="#b9d6f2" /><path d="M0 128L42 74L76 116L122 62L200 134V200H0Z" fill="#dcebfa" /><path d="M42 74l-14 18 10-3 6 6 7-7 7 2ZM122 62l-16 19 11-3 6 7 8-8 11 3Z" fill="#fff" /><path d="M0 164Q100 146 200 164V200H0Z" fill="#fff" /><path d="M22 168l12-34 12 34ZM168 170l10-28 10 28Z" fill="#6fa88f" /><path d="M27 154q7 4 14 0l-7-20ZM172 158q6 3 12 0l-6-16Z" fill="#fff" /><g fill="#fff">{[[18, 26, 3], [52, 44, 2], [86, 20, 2.4], [148, 28, 3], [182, 56, 2.4], [14, 92, 2], [188, 104, 3], [70, 70, 2]].map(([x, y, r]) => star(x!, y!, r))}</g></>,
  'scene-sakura': <><rect width="200" height="200" fill="#fde3ec" /><circle cx="100" cy="96" r="78" fill="#fff2f6" /><path d="M-4 200Q14 130 4 60M4 100Q30 74 60 34" fill="none" stroke="#9a6a5c" strokeWidth="9" strokeLinecap="round" /><g fill="#f9b3c8"><circle cx="6" cy="34" r="30" /><circle cx="44" cy="20" r="26" /><circle cx="78" cy="10" r="19" /><circle cx="22" cy="68" r="17" /></g><g fill="#ffd0de"><circle cx="0" cy="22" r="19" /><circle cx="38" cy="10" r="17" /><circle cx="18" cy="56" r="10" /></g><path d="M0 172Q100 160 200 172V200H0Z" fill="#c9e3b4" /><g fill="#f59ab6">{[[122, 34], [160, 62], [142, 20], [184, 110], [18, 128], [176, 30], [170, 184], [30, 186]].map(([x, y]) => <ellipse key={x} cx={x} cy={y} rx="4" ry="2.4" transform={`rotate(${x! * 7} ${x} ${y})`} />)}</g></>,
  ...PLACES, ...WORLDS,
  'scene-lantern': <><rect width="200" height="200" fill="#5b1f3d" /><circle cx="100" cy="98" r="82" fill="#7d2c48" /><path d="M0 26Q50 48 100 28T200 24" fill="none" stroke="#f2c14e" strokeWidth="2" />{[[22, 34, 1], [58, 38, 0.8], [146, 26, 0.8], [180, 24, 1]].map(([x, y, k]) => <g key={x} transform={`translate(${x} ${y}) scale(${k})`}><path d="M0 0v8M0 38v12" stroke="#f2c14e" strokeWidth="2.5" /><ellipse cy="23" rx="17" ry="15" fill="#f0524b" /><path d="M-7 9q-6 14 0 28M7 9q6 14 0 28" fill="none" stroke="#ffb08a" strokeWidth="1.8" /><path d="M-8 8H8M-8 38H8" stroke="#ffd45c" strokeWidth="4" strokeLinecap="round" /></g>)}<path d="M0 172Q100 160 200 172V200H0Z" fill="#3e1430" /><g fill="#ffe08a">{[[30, 118], [168, 112], [14, 146], [186, 142], [84, 16], [118, 14]].map(([x, y]) => star(x!, y!))}</g></>,
  'scene-rainbow': <><rect width="200" height="200" fill="#d5effb" /><g fill="none" strokeWidth="9">{['#f28b82', '#fbbc62', '#fde37a', '#9ed99b', '#8bc4ee', '#c0a6ec'].map((c, i) => <circle key={c} cx="100" cy="132" r={118 - i * 9} stroke={c} />)}</g><path d="M0 160Q100 140 200 160V200H0Z" fill="#a9dba0" /><g fill="#fff"><circle cx="18" cy="140" r="15" /><circle cx="36" cy="146" r="12" /><circle cx="182" cy="140" r="15" /><circle cx="164" cy="146" r="12" /></g></>,
}

/** 換了造型，尾巴織的布也跟著換：深色與重點色。 */
const CLOTHS: Record<string, Cloth> = {
  'hat-crown': { ...cloth('#2b2350', '#e8782a', '#ffe6b0'), edge: '#d9a441', pic: '#d9a441' },
  'wear-cape': cloth('#2f2a78', '#e9a93a', '#f1ecff'), 'hat-beanie': cloth('#4a68b8', '#ef7f6d', '#f3f7ff'), 'wear-scarf': cloth('#4a68b8', '#e9a93a', '#f3f7ff'), 'hat-wreath': cloth('#a8476a', '#f2a93f', '#fff0f4'), 'wear-sakura': cloth('#a8476a', '#7fb873', '#fff0f4'),
  ...CLOTH_OF, ...TASTE_CLOTH,
}
const HAT = 'translate(0 -30) scale(.95) translate(-100 -66)', PHONES = 'translate(0 6) scale(1.02) translate(-100 -94)', NECK = 'scale(.44) translate(-150 -264)', BACK = 'translate(0 -8) scale(.6) translate(-150 -236)'
const GLORY = new Set(SKINS.filter(isGlory).map((k) => k.id))
/** label 給看不到圖的人聽；旁邊已經有文字時不用寫。ahead 是還沒長到，只看得到影子；mood 換了會跳一下。 */
export function SproutArt({ worn, stage, label, ahead, mood = 'calm', bare }: { /** 站在小房間裡：不畫背景，畫在房間的哪裡、多大。 */ bare?: { x: number; y: number; width: number; height: number }; worn: Worn; stage: number; label?: string; ahead?: boolean; mood?: Mood }) {
  const id = useId().replace(/\W/g, ''), { hat = '', wear: dress = '', face = '', back = '' } = worn, nest = POTS[worn.pot ?? ''], wear = WEARS[dress]
  const b = beast(id, stage, {
    tucked: !!(nest || back), dressed: !!wear, cloth: CLOTHS[hat] ?? CLOTHS[dress], glasses: face === 'face-round', cheer: mood === 'cheer' && !nest,
    face: face === 'face-shades' ? 'shades' : mood === 'cheer' ? 'cheer' : mood === 'happy' ? 'giggle' : face in FACES ? FACES[face as keyof typeof FACES] : null,
    hat: isYarn(hat) ? YARN[hat] : hat in YEARS ? 'cap' : !hat ? 'none' : hat === 'hat-phones' || hat === 'hat-bow' ? 'loose' : 'other',
  })
  /** 靠任務得到的戴愈多，周圍的光愈亮。 */
  const glory = Object.values(worn).filter((k) => GLORY.has(k)).length
  return (
    <svg className={bare ? undefined : 'sprout-art'} {...bare} overflow={bare && 'visible'} viewBox="0 0 200 200" role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label} data-ahead={ahead || undefined} data-mood={mood}>
      <Defs /><defs dangerouslySetInnerHTML={{ __html: b.defs }} />
      {!bare && (SCENES[worn.scene ?? ''] ?? SCENES[''])}
      {glory > 2 && <g fill="none" stroke={GOLD}><circle cx="100" cy="98" r="86" strokeWidth="1.5" opacity=".8" /><circle cx="100" cy="98" r="92" strokeWidth="2.5" strokeDasharray="1 10" strokeLinecap="round" /></g>}
      <ellipse cx={b.at.x + 6} cy="181" rx={nest ? 46 : 40} ry="4.5" fill="#3b2614" opacity=".2" />
      <g className="sprout-top">
        <g transform={nest ? `translate(0 ${-14 - b.at.lift})` : undefined}>
          {back && <g transform={b.at.neck}><g transform={BACK}>{BACKS[back]}</g></g>}
          <Part art={b.tail} />
          {wear?.behind && <g transform={b.at.neck}><g transform={NECK}>{wear.behind}</g></g>}
          <Part art={b.body} />
          <Part art={b.head} />
          {hat && !isYarn(hat) && <g transform={b.at.head}><g transform={hat === 'hat-phones' ? PHONES : HAT}>{HATS[hat]}</g></g>}
          {wear && <g transform={b.at.neck}><g transform={NECK}>{wear.front}</g></g>}
          <Part art={b.scarf} />
          <Part art={b.arms} />
        </g>
      </g>
      {nest && <g transform={`translate(${b.at.x - 100} 0)`}><g transform="translate(100 180) scale(.85) translate(-100 -180)">{nest}</g><g fill="#fff8ec" stroke="#2f7062" strokeWidth="1"><ellipse cx="80" cy="130" rx="8" ry="6" /><ellipse cx="120" cy="130" rx="8" ry="6" /></g></g>}
      {worn.friend && (worn.friend === CUB ? <Part art={cub(`${id}c`)} at="translate(25 163) scale(.36)" /> : <g transform="matrix(-1 0 0 1 195 0)">{FRIENDS[worn.friend]}</g>)}
      {glory > 0 && <g className="sprout-shine"><Star x={22} y={34} size={0.9} /><Star x={180} y={26} size={0.7} />{glory > 1 && <><Star x={186} y={78} size={0.5} /><Star x={14} y={88} size={0.6} /></>}{glory > 2 && <><Star x={40} y={14} size={0.5} /><Star x={160} y={12} size={0.5} /><Star x={12} y={114} size={0.6} /></>}</g>}
    </svg>
  )
}
const CUB = 'friend-puff'
/** 每一個造型都有圖。 */
export const DRAWN = [CUB, ...[POTS, HATS, YARN, FACES, WEARS, BACKS, FRIENDS, SCENES].flatMap((x) => Object.keys(x))].filter(Boolean)
