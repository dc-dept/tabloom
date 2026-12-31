import type { ReactNode } from 'react'
import type { Worn } from '../../../shared/learn/sprout.ts'

// 小苗是一株棉花（tabloom 的 loom 是織布機）：帶殼的種子、子葉、站起來、花苞、開花，最後結出棉花，圍上自己的棉花織的圍巾。
// 每一階的輪廓、高矮與表情都不同，認得出是同一株靠的是米白色的臉和分得開的眼睛。
// 都是自己畫的 SVG，畫布是 200 × 200。顏色不跟著深色模式變，像一張貼紙。
const INK = '#2f3a34', LEAF = '#58a868', DEEP = '#3b8455', FRESH = '#8ccb74', CREAM = '#fff0d2', TAN = '#f8dfb6'

type At = { x: number; y: number; turn?: number; size?: number }
const put = ({ x, y, turn = 0, size = 1 }: At) => `translate(${x} ${y}) rotate(${turn}) scale(${size})`
/** 剛長出來的子葉，像一對心形的耳朵。 */
const Ear = ({ color = LEAF, ...at }: At & { color?: string }) => (
  <g transform={put(at)}><path d="M0 0C-15-5-25-22-19-37C-15-46-4-46 0-38C4-46 15-46 19-37C25-22 15-5 0 0Z" fill={color} /><path d="M0-4V-27M0-14L-9-24M0-14L9-24" fill="none" stroke={DEEP} strokeWidth="2" strokeLinecap="round" opacity=".45" /></g>
)
/** 棉花真正的葉子，分成三瓣。 */
const Leaf = ({ color = LEAF, ...at }: At & { color?: string }) => (
  <g transform={put(at)}><path d="M0 0C-12-1-25-9-29-23C-22-26-16-24-12-20C-15-32-9-44 0-52C9-44 15-32 12-20C16-24 22-26 29-23C25-9 12-1 0 0Z" fill={color} /><path d="M0-3V-38M0-6L-18-18M0-6L18-18" fill="none" stroke={DEEP} strokeWidth="2" strokeLinecap="round" opacity=".45" /></g>
)
const Bud = (at: At) => (
  <g transform={put(at)}><path d="M0 2C-13-6-11-26 1-37C12-27 13-6 0 2Z" fill="#f79ab0" /><path d="M1-37C-2-26 5-14 1 0C13-6 12-27 1-37Z" fill="#e87796" /><path d="M0 5C-13 4-17-6-14-16L-8-9L-5-17L0-8L5-17L8-9L14-16C17-6 13 4 0 5Z" fill={FRESH} /><path d="M0 5C13 4 17-6 14-16L8-9L5-17L0-8Z" fill={LEAF} /></g>
)
const PETAL = 'M0 0C-27-14-37-44-22-60C-14-68-5-61 0-63C7-60 15-68 22-60C37-44 27-14 0 0Z'
const Flower = (at: At) => (
  <g transform={put(at)}>{[144, -144, 72, -72, 0].map((a) => <g key={a} transform={`rotate(${a})`}><path d={PETAL} fill={a % 144 ? '#ffb3c3' : '#ffc4d0'} stroke="#f48fa9" strokeWidth="1.5" /><path d="M0-34V-54M-7-34L-12-50M7-34L12-50" fill="none" stroke="#ef7f9c" strokeWidth="2" strokeLinecap="round" opacity=".6" /></g>)}<circle r="37" fill="#d95f80" /></g>
)
/** 裂開的棉桃：一團白棉花坐在星形的殼上。 */
const Boll = (at: At) => (
  <g transform={put(at)}><g fill="#e6dcc8"><circle cx="-9" cy="-8" r="10" /><circle cx="10" cy="-8" r="10" /><circle cy="-4" r="10" /></g><g fill="#fffdf7"><circle cx="-9" cy="-11" r="9.5" /><circle cx="9" cy="-11" r="9.5" /><circle cy="-19" r="10" /><circle cy="-8" r="8" /></g><path d="M0 8C-10 7-17 1-19-8C-12-7-7-4-4 0L0-7L4 0C7-4 12-7 19-8C17 1 10 7 0 8Z" fill="#a9744a" /></g>
)
/** 滿頭的棉花，比臉大一圈。 */
const Cloud = (at: At) => {
  const puffs = [[-39, 6, 17], [-38, -17, 18], [-23, -37, 19], [2, -45, 20], [26, -36, 19], [39, -15, 18], [39, 7, 17], [-29, 24, 15], [29, 24, 15]] as const
  return <g transform={put(at)}><g fill="#e6dcc8">{puffs.map(([x, y, r]) => <circle key={x} cx={x} cy={y + 4} r={r} />)}</g><g fill="#fffdf7">{puffs.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} />)}<circle r="38" /></g><path d="M-44-14q3-9 12-9M-8-50q6-8 14-4M32-30q9-1 11 8" fill="none" stroke="#e6dcc8" strokeWidth="3" strokeLinecap="round" /></g>
}
const Stem = ({ d, width = 6 }: { d: string; width?: number }) => <path d={d} fill="none" stroke={DEEP} strokeWidth={width} strokeLinecap="round" />

/** 每一階的臉在哪裡、多大；帽子與表情跟著臉走。back 畫在臉後面，front 在前面。 */
export const BODIES: { x: number; y: number; r: number; back?: ReactNode; front?: ReactNode; /** 戴了會蓋住頭頂的帽子就不畫。 */ cap?: ReactNode }[] = [
  { x: 100, y: 121, r: 25, cap: <><path d="M100 88C99 80 102 75 108 71" fill="none" stroke={LEAF} strokeWidth="5" strokeLinecap="round" /><path d="M107 73C106 62 114 57 125 58C125 68 118 75 107 73Z" fill={FRESH} /><path d="M74 114C74 95 86 85 100 85S126 95 126 114L118 107L111 114L103 106L95 114L86 107Z" fill="#a9744a" /><path d="M84 101Q88 93 96 91" fill="none" stroke="#c99566" strokeWidth="4" strokeLinecap="round" /></> },
  { x: 100, y: 101, r: 28, back: <><Stem d="M100 120V146" width={11} /><Ear x={92} y={82} turn={-30} size={1.05} /><Ear x={108} y={82} turn={34} size={0.95} color={FRESH} /></> },
  { x: 100, y: 85, r: 28, back: <><Stem d="M100 104C97 118 101 128 100 146" width={11} /><Stem d="M100 124Q82 126 74 116" width={5} /><Leaf x={76} y={119} turn={-72} size={0.62} /><g className="sprout-wave"><Stem d="M100 124Q120 124 128 110" width={5} /><Leaf x={127} y={113} turn={38} size={0.66} color={FRESH} /></g><Leaf x={88} y={64} turn={-48} size={0.72} color={DEEP} /><Leaf x={112} y={64} turn={48} size={0.72} color={DEEP} /><Leaf x={100} y={64} size={0.86} color={FRESH} /></> },
  { x: 98, y: 83, r: 29, back: <><Stem d="M98 104C95 118 101 128 100 146" width={12} /><Stem d="M99 126Q74 132 68 118" width={5} /><Leaf x={70} y={122} turn={-60} size={0.7} /><Stem d="M99 126Q126 132 132 118" width={5} /><Leaf x={130} y={122} turn={60} size={0.7} color={FRESH} /><Leaf x={82} y={69} turn={-74} size={0.7} color={DEEP} /><Leaf x={114} y={69} turn={74} size={0.7} color={DEEP} /><Stem d="M98 62C98 54 99 52 102 49" width={7} /><Bud x={101} y={53} turn={10} size={1.28} /></> },
  { x: 100, y: 71, r: 28, back: <><Stem d="M100 104C97 118 101 128 100 146" width={12} /><Stem d="M100 130Q76 138 66 126" width={5} /><Leaf x={68} y={129} turn={-66} size={0.74} /><Stem d="M100 130Q124 138 134 126" width={5} /><Leaf x={132} y={129} turn={66} size={0.74} color={FRESH} /><Flower x={100} y={71} size={0.86} /></> },
  { x: 100, y: 76, r: 28, back: <><Stem d="M100 104V146" width={13} /><Stem d="M100 128Q66 136 44 112" width={5} /><Stem d="M100 128Q134 136 156 112" width={5} /><Leaf x={64} y={128} turn={-118} size={0.56} /><Leaf x={136} y={128} turn={118} size={0.56} color={FRESH} /><Boll x={42} y={106} turn={-16} size={0.82} /><Boll x={158} y={106} turn={16} size={0.82} /><Cloud x={100} y={72} /></>,
    front: <><path d="M106 110L119 109L123 133L109 135Z" fill="#2f7f86" /><path d="M108 119l12-1M109 126l13-1" stroke="#ffe3a3" strokeWidth="2.5" /><path d="M110 135v4M114 134.500v4M118 134v4M122 133.500v4" stroke="#2f7f86" strokeWidth="2" strokeLinecap="round" /><path d="M78 101Q100 113 122 101Q127 109 121 113Q100 124 79 113Q73 109 78 101Z" fill="#3f9aa0" /><path d="M87 105l-2 10M96 107.500l-1 10.500M105 107.500l1 10.500M114 105l2 10" stroke="#ffe3a3" strokeWidth="2.5" /></> },
]

const pot = (fill: string, rim: string, extra?: ReactNode) => <><path d="M62 130H138L130 174Q129 180 122 180H78Q71 180 70 174Z" fill={fill} /><rect x="56" y="120" width="88" height="16" rx="6" fill={rim} />{extra}</>
const POTS: Record<string, ReactNode> = {
  '': pot('#d9845b', '#e79a72'),
  'pot-mug': <><path d="M136 134h10a14 14 0 0 1 0 30h-12" fill="none" stroke="#f3f0e8" strokeWidth="8" /><path d="M60 122H140V168Q140 180 128 180H72Q60 180 60 168Z" fill="#fbf8f1" stroke="#e4ddcd" strokeWidth="2" /><path d="M60 146H140V158H60Z" fill="#7fb7c9" /></>,
  'pot-cat': pot('#f0b56a', '#f6c684', <><path d="M60 122L64 104L80 120ZM140 122L136 104L120 120Z" fill="#f6c684" /><g stroke={INK} strokeWidth="2.4" strokeLinecap="round" fill="none"><path d="M88 152v3M112 152v3M96 160q4 4 4 0q0 4 4 0M72 156l-9-2M72 162l-9 2M128 156l9-2M128 162l9 2" /></g><path d="M97 157h6l-3 3Z" fill="#e0737d" /></>),
  'pot-pixel': <><path d="M56 120h88v16h-8v28h-8v16H72v-16h-8v-28h-8Z" fill="#6c7bd9" /><path d="M56 120h88v8H56Z" fill="#8f9cf0" /><path d="M80 144h8v8h-8zM112 144h8v8h-8zM88 152h24v8H88zM88 160h8v8h-8zM104 160h8v8h-8z" fill="#ffe08a" /></>,
  'pot-star': pot('#3b3f77', '#555aa3', <g fill="#ffe08a"><path d="M100 144l3.5 7 7.5 1-5.5 5 1.5 8-7-4-7 4 1.5-8-5.5-5 7.5-1Z" /><circle cx="78" cy="148" r="2" /><circle cx="122" cy="166" r="2" /><circle cx="124" cy="146" r="1.6" /><circle cx="82" cy="168" r="1.6" /></g>),
  'pot-rocket': <><path d="M88 176h24l-5 16-7-6-7 6Z" fill="#ffb347" /><path d="M66 146l-14 28 20-6ZM134 146l14 28-20-6Z" fill="#e2574c" /><path d="M62 126Q64 168 80 180H120Q136 168 138 126Z" fill="#eef2f6" /><rect x="56" y="118" width="88" height="14" rx="7" fill="#e2574c" /><circle cx="100" cy="154" r="11" fill="#7cc4e8" stroke="#8a97a6" strokeWidth="4" /></>,
  'pot-gold': pot('#e8b32c', '#f8cf57', <><path d="M74 140l4 32" stroke="#fff3c4" strokeWidth="6" strokeLinecap="round" opacity=".8" /><path d="M100 146l9 10-9 13-9-13Z" fill="#d9536f" /><path d="M91 156h18" stroke="#ffd6de" strokeWidth="1.5" /></>),
}

const eye = (x: number, up = 0) => <><ellipse cx={x} cy="93" rx="4.8" ry="6" fill={INK} /><circle cx={x + 1.5} cy={90.5 - up} r="1.9" fill="#fff" /></>
const eyes = <g className="sprout-eyes">{eye(84)}{eye(116)}</g>
const smile = <path d="M94 100q6 6.5 12 0" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
const grin = <path d="M92 99Q100 102 108 99Q107 110 100 110T92 99Z" fill="#b8484f" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
const joy = <path d="M78 95q6-8 12 0M110 95q6-8 12 0" fill="none" stroke={INK} strokeWidth="3.6" strokeLinecap="round" />
/** 沒有換表情時，每一階有自己的心情：好奇、微笑、打招呼、期待、開心、滿足。 */
const MOODS: ReactNode[] = [
  <>{eyes}<ellipse cx="100" cy="102" rx="3" ry="3.5" fill={INK} /></>, <>{eyes}{smile}</>, <>{eyes}{grin}</>,
  <><g className="sprout-eyes">{eye(85, 1)}{eye(117, 1)}</g><path d="M96 101q5 4 9-1" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" /></>, <>{joy}{grin}</>, <>{eyes}{grin}</>,
]
const FACES: Record<string, ReactNode> = {
  'face-wink': <><circle cx="86" cy="92" r="4.2" fill={INK} /><path d="M108 93q6-6 12 0" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" /><path d="M92 100q8 11 16 0Z" fill="#d95f6b" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" /></>,
  'face-sleepy': <><path d="M80 91q6 6 12 0M108 91q6 6 12 0" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" /><circle cx="100" cy="103" r="3.5" fill={INK} /><path d="M136 78h9l-9 10h9M150 62h7l-7 8h7" fill="none" stroke="#4b5f86" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></>,
  'face-round': <>{eyes}{smile}<g fill="#ffffff55" stroke="#8a4f2a" strokeWidth="3"><circle cx="86" cy="92" r="11" /><circle cx="114" cy="92" r="11" /><path d="M97 91q3-3 6 0" fill="none" /></g></>,
  'face-shades': <><path d="M70 84h60v5q0 13-13 13t-14-13h-6q-1 13-14 13t-13-13Z" fill="#22282c" /><path d="M78 88l6 8M110 88l6 8" stroke="#ffffff88" strokeWidth="3" strokeLinecap="round" /><path d="M95 107q6 4 12-1" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" /></>,
}

const HATS: Record<string, ReactNode> = {
  'hat-straw': <><ellipse cx="100" cy="68" rx="52" ry="11" fill="#f0cd7d" /><path d="M72 66Q72 36 100 36T128 66Q100 74 72 66Z" fill="#f7dc98" /><path d="M72 58Q100 67 128 58V66Q100 74 72 66Z" fill="#d9604f" /></>,
  'hat-bow': <g transform="rotate(14 124 62)"><path d="M124 62L104 48Q98 62 104 76ZM124 62L144 48Q150 62 144 76Z" fill="#f2789f" /><circle cx="124" cy="62" r="6.5" fill="#d9557f" /></g>,
  'hat-cap': <><path d="M66 70Q66 38 100 38T134 70Q100 62 66 70Z" fill="#3d7fd0" /><path d="M112 65Q150 60 160 74Q136 78 112 71Z" fill="#2c62a8" /><circle cx="100" cy="38" r="4" fill="#2c62a8" /><circle cx="92" cy="54" r="7" fill="#fff" /></>,
  'hat-phones': <><path d="M60 92Q58 46 100 46T140 92" fill="none" stroke="#39434a" strokeWidth="7" /><rect x="50" y="80" width="17" height="28" rx="8" fill="#ef6f6c" /><rect x="133" y="80" width="17" height="28" rx="8" fill="#ef6f6c" /></>,
  'hat-wizard': <><path d="M70 66Q88 44 92 10Q114 34 130 66Q100 76 70 66Z" fill="#6a4fb3" /><ellipse cx="100" cy="68" rx="46" ry="9" fill="#553c98" /><path d="M100 42l2.6 5 5.4 1-4 4 1 5.5-5-2.6-5 2.6 1-5.5-4-4 5.4-1Z" fill="#ffe08a" /></>,
  'hat-explorer': <><ellipse cx="100" cy="68" rx="54" ry="10" fill="#9c7a4c" /><path d="M70 66Q70 34 86 36Q100 42 114 36Q130 34 130 66Q100 74 70 66Z" fill="#b8935f" /><path d="M70 57Q100 66 130 57V66Q100 74 70 66Z" fill="#5d4527" /></>,
  'hat-crown': <><path d="M68 68L64 34L84 50L100 28L116 50L136 34L132 68Q100 76 68 68Z" fill="#f8cf57" stroke="#d9a520" strokeWidth="2" strokeLinejoin="round" /><circle cx="100" cy="58" r="5" fill="#e2574c" /><circle cx="80" cy="59" r="3.5" fill="#4aa3df" /><circle cx="120" cy="59" r="3.5" fill="#4aa3df" /></>,
  'hat-grad': <><path d="M74 56V70Q100 78 126 70V56Z" fill="#2b3a55" /><path d="M100 34L152 52L100 70L48 52Z" fill="#3a4d70" /><path d="M100 52L142 56V76" fill="none" stroke="#ffd45c" strokeWidth="3" /><circle cx="142" cy="79" r="4.5" fill="#ffd45c" /></>,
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
  '': <><rect width="200" height="200" fill="#d9eadb" /><circle cx="100" cy="92" r="82" fill="#e9f4e6" /><path d="M0 172Q100 160 200 172V200H0Z" fill="#c3dcc6" /></>,
  'scene-sea': <><rect width="200" height="200" fill="#bfe6f5" /><circle cx="160" cy="36" r="17" fill="#ffdf6b" /><path d="M0 118q17-9 34 0t34 0 34 0 34 0 34 0 34 0V200H0Z" fill="#5cb8d6" /><path d="M0 134q17-7 34 0t34 0 34 0 34 0 34 0 34 0" fill="none" stroke="#dff5fb" strokeWidth="3" /><path d="M0 164Q100 146 200 164V200H0Z" fill="#f6e2b0" /></>,
  'scene-night': <><rect width="200" height="200" fill="#28315c" /><path d="M172 14a20 20 0 1 0 22 27a16 16 0 0 1-22-27Z" fill="#ffe9a3" /><g fill="#fff">{[[24, 30], [52, 18], [84, 34, 1.2], [118, 16], [30, 78, 1.2], [178, 84], [14, 112, 1.2], [186, 24, 1.2], [44, 54, 1.2]].map(([x, y, r]) => star(x!, y!, r))}</g><path d="M0 166Q60 146 110 162T200 158V200H0Z" fill="#1b2244" /></>,
  'scene-camp': <><rect width="200" height="200" fill="#ffd9a8" /><path d="M0 120L36 72L66 110L108 58L150 108L172 84L200 116V200H0Z" fill="#7fa88b" /><path d="M0 158Q100 142 200 158V200H0Z" fill="#54805f" /><path d="M6 170L34 112L62 170Z" fill="#ef7d57" /><path d="M24 170L34 134L44 170Z" fill="#7a3b26" /></>,
  'scene-game': <><rect width="200" height="200" fill="#241f3d" /><g stroke="#ff5fa2" strokeWidth="1.5" opacity=".7"><path d="M0 150H200M0 162H200M0 178H200M100 150V200M70 150L40 200M130 150L160 200M40 150L-20 200M160 150L220 200" /></g><g fill="#58e6d9"><path d="M20 30h8v8h8v8h-8v8h-8v-8h-8v-8h8zM168 40h8v8h-8zM180 52h8v8h-8z" /></g><g fill="#ffd45c"><path d="M150 18h16v4h4v16h-4v4h-16v-4h-4V22h4z" /></g><path d="M156 24h4v12h-4z" fill="#b98512" /></>,
  'scene-rainbow': <><rect width="200" height="200" fill="#d5effb" /><g fill="none" strokeWidth="9">{['#f28b82', '#fbbc62', '#fde37a', '#9ed99b', '#8bc4ee', '#c0a6ec'].map((c, i) => <circle key={c} cx="100" cy="132" r={118 - i * 9} stroke={c} />)}</g><path d="M0 160Q100 140 200 160V200H0Z" fill="#a9dba0" /><g fill="#fff"><circle cx="18" cy="140" r="15" /><circle cx="36" cy="146" r="12" /><circle cx="182" cy="140" r="15" /><circle cx="164" cy="146" r="12" /></g></>,
}

/** 蓋不住頭頂的。 */
const LIGHT = ['hat-bow', 'hat-phones']
const HEAD = 'M100 55C124 55 139 72 139 94C139 115 122 126 100 126S61 115 61 94C61 72 76 55 100 55Z'
/** label 給看不到圖的人聽；旁邊已經有文字時不用寫。ahead 是還沒長到，只看得到影子。 */
export function SproutArt({ worn, stage, label, ahead }: { worn: Worn; stage: number; label?: string; ahead?: boolean }) {
  const { x, y, r, back, front, cap } = BODIES[stage] ?? BODIES[0]!
  const head = `translate(${x} ${y}) scale(${r / 38}) translate(-100 -92)`
  return (
    <svg className="sprout-art" data-ahead={ahead || undefined} viewBox="0 0 200 200" role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label}>
      {SCENES[worn.scene ?? ''] ?? SCENES['']}
      <ellipse cx="100" cy="181" rx="38" ry="5" fill="#00000022" />
      <g className="sprout-top">
        {back}
        <g transform={head}>
          <path d={HEAD} fill={CREAM} /><path d="M139 94C139 115 122 126 100 126C86 126 74 122 67 113C96 124 128 114 134 76Q139 84 139 94Z" fill={TAN} />
          <ellipse cx="73" cy="103" rx="7" ry="4.5" fill="#f58f7c" opacity=".6" /><ellipse cx="127" cy="103" rx="7" ry="4.5" fill="#f58f7c" opacity=".6" />
          {FACES[worn.face ?? ''] ?? MOODS[stage] ?? MOODS[0]}
        </g>
        {front}
        {(!worn.hat || LIGHT.includes(worn.hat)) && cap}
        {worn.hat && <g transform={head}>{HATS[worn.hat]}</g>}
      </g>
      <g transform="translate(100 180) scale(.74) translate(-100 -180)">{POTS[worn.pot ?? ''] ?? POTS['']}</g>
      {worn.friend && FRIENDS[worn.friend]}
    </svg>
  )
}
/** 每一個造型都有圖。 */
export const DRAWN = [POTS, HATS, FACES, FRIENDS, SCENES].flatMap((x) => Object.keys(x)).filter(Boolean)
