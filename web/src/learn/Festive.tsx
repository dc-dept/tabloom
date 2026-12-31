import { useState, type CSSProperties, type ReactNode } from 'react'
import { festivalOn, type FestivalKind } from '../../../shared/learn/festive.ts'
import { clock } from '../api.ts'
import { useLook } from '../account/theme.ts'

// 節慶的圖都是自己畫的，淺色與深色底上都看得清楚。這裡可以用紅色：是裝飾，不是過期或刪除。
const RED = '#d9412f', DEEP = '#a92b1f', GOLD = '#f2b53a', GREEN = '#3f9563', DARK = '#23694a', CREAM = '#fff4dc', BROWN = '#8a5a34', ORANGE = '#ee8434', SKY = '#4a9fc4', ROSE = '#e4738c'

/** 放在哪裡、多大；每個小東西原本都畫在 24 × 24 的格子裡。 */
const Put = ({ x, y, size = 24, sway, children }: { x: number; y: number; size?: number; /** 輕輕晃幾下。 */ sway?: boolean; children: ReactNode }) =>
  <g transform={`translate(${x} ${y}) scale(${size / 24})`}><g className={sway ? 'sway' : undefined}>{children}</g></g>

const Burst = ({ color = GOLD }: { color?: string }) => <g stroke={color} strokeWidth="1.8" strokeLinecap="round">{Array.from({ length: 10 }, (_, i) => {
  const a = i * Math.PI / 5, at = (r: number) => `${(12 + Math.cos(a) * r).toFixed(1)} ${(12 + Math.sin(a) * r).toFixed(1)}`
  return <path key={i} d={`M${at(4)}L${at(i % 2 ? 7.5 : 10.5)}`} />
})}</g>
const Lantern = () => <><path d="M12 0v5M12 19v4" stroke={GOLD} strokeWidth="1.4" /><path d="M10 23l2-3 2 3" fill="none" stroke={GOLD} strokeWidth="1.2" /><ellipse cx="12" cy="12" rx="10" ry="7" fill={RED} /><path d="M12 5c-5 3-5 11 0 14M12 5c5 3 5 11 0 14" fill="none" stroke={DEEP} strokeWidth=".9" /><path d="M8.5 4.5h7v1.8h-7zM8.5 17.7h7v1.8h-7z" fill={GOLD} /></>
const Bowl = () => <><circle cx="8" cy="10.5" r="3.4" fill="#fff" stroke="#e6d3c0" strokeWidth=".6" /><circle cx="16" cy="10.5" r="3.4" fill="#fff" stroke="#e6d3c0" strokeWidth=".6" /><circle cx="12" cy="9" r="3.6" fill="#f7b8c2" /><path d="M1.5 11.5h21c0 5-3.5 9-8 9.500h-5c-4.5-.5-8-4.5-8-9.500z" fill={RED} /><path d="M3 14.500c6 2 12 2 18 0" fill="none" stroke={GOLD} strokeWidth="1.1" /></>
const Zongzi = () => <><path d="M12 0v5" stroke={BROWN} strokeWidth="1.2" /><path d="M12 3.500c1.5 0 10 13.5 10 15.500s-20 2-20 0 8.5-15.5 10-15.500z" fill={GREEN} /><path d="M12 3.500c-1 5-1 11 2 17 4-.2 8-.7 8-1.5 0-2-8.5-15.5-10-15.500z" fill={DARK} /><path d="M6 13.200c4 1.6 8 1.6 12.2 0M12 11l-2.5-2M12 14l3-2.5" fill="none" stroke={GOLD} strokeWidth="1.3" strokeLinecap="round" /></>
const Moon = () => <><circle cx="12" cy="12" r="10.5" fill={GOLD} /><g fill="#dd9a26" opacity=".55"><circle cx="8" cy="8" r="2" /><circle cx="16.5" cy="10" r="1.3" /><circle cx="14" cy="17" r="1.7" /></g></>
const Pumpkin = () => <><path d="M12 6c0-2 .8-3.5 2.5-4" fill="none" stroke={DARK} strokeWidth="2" strokeLinecap="round" /><ellipse cx="7" cy="14" rx="5.5" ry="7.5" fill={ORANGE} /><ellipse cx="17" cy="14" rx="5.5" ry="7.5" fill={ORANGE} /><ellipse cx="12" cy="14" rx="5.5" ry="8.2" fill="#f69b4f" /><path d="M6.5 12.500l2-2.5 2 2.500zM13.5 12.500l2-2.5 2 2.500zM6.5 15.500c3 4.5 8 4.5 11 0l-2 .6-1.5-.8-2 1-2-1-1.5.8z" fill="#4d2a12" /></>
const Tree = () => <><path d="M10.5 19h3v4h-3z" fill={BROWN} /><path d="M12 2.500l5.5 7h-3l5 6h-3l4 5h-17l4-5h-3l5-6h-3z" fill={GREEN} /><path d="M12 0l1 2.3 2.5.2-1.9 1.6.6 2.400L12 5.2 9.8 6.500l.6-2.4-1.9-1.6 2.5-.2z" fill={GOLD} /><g><circle cx="10.5" cy="11" r="1.1" fill={RED} /><circle cx="14" cy="14" r="1.1" fill={GOLD} /><circle cx="9" cy="17.5" r="1.1" fill={GOLD} /><circle cx="15" cy="18" r="1.1" fill={RED} /></g></>
const Gift = ({ color, band }: { color: string; band: string }) => <><path d="M3 10h18v13H3z" fill={color} /><path d="M1.5 7h21v4.500h-21z" fill={color} /><path d="M1.5 11.500h21" stroke="#0002" /><path d="M10.3 7h3.400v16h-3.400z" fill={band} /><path d="M12 7C9 1 4 3 6 6zM12 7c3-6 8-4 6-1z" fill="none" stroke={band} strokeWidth="1.8" /></>
const Bunny = () => <><ellipse cx="9.5" cy="5" rx="1.9" ry="5" fill={CREAM} transform="rotate(-10 9.5 5)" /><ellipse cx="14.5" cy="5" rx="1.9" ry="5" fill={CREAM} transform="rotate(12 14.5 5)" /><ellipse cx="12" cy="18.5" rx="7" ry="5.5" fill={CREAM} /><circle cx="12" cy="12" r="5" fill={CREAM} /><circle cx="10" cy="11.5" r=".8" fill="#4d2a12" /><circle cx="14" cy="11.5" r=".8" fill="#4d2a12" /><path d="M11.2 13.500h1.600l-.8.900z" fill={ROSE} /></>
const Ghost = () => <><path d="M3.5 22V11a8.5 9 0 0 1 17 0v11l-2.8-2.400L15 22l-3-2.400L9 22l-2.7-2.400z" fill="#f4f1ff" stroke="#b9aede" strokeWidth=".9" /><circle cx="9" cy="11" r="1.3" fill="#43386b" /><circle cx="15" cy="11" r="1.3" fill="#43386b" /><ellipse cx="12" cy="15" rx="1.3" ry="1.7" fill="#43386b" /></>
const Blossom = () => <>{[0, 72, 144, 216, 288].map((a) => <circle key={a} cx="12" cy="6.5" r="4.6" fill={ROSE} transform={`rotate(${a} 12 12)`} />)}<circle cx="12" cy="12" r="2.6" fill={GOLD} /></>
const Flake = () => <g stroke={SKY} strokeWidth="1.8" strokeLinecap="round" fill="none">{[0, 60, 120].map((a) => <path key={a} d="M12 1.5v21M8.8 4l3.2 3 3.2-3M8.8 20l3.2-3 3.2 3" transform={`rotate(${a} 12 12)`} />)}</g>
const Pot = () => <><path d="M1 11.500h3.500M19.5 11.500H23" stroke={BROWN} strokeWidth="2.6" strokeLinecap="round" /><path d="M3 10h18v5c0 4.5-3 7-6 7H9c-3 0-6-2.5-6-7z" fill={BROWN} /><path d="M3 13.500h18" stroke={GOLD} strokeWidth="1.3" /><path d="M2.5 10c1.5-4 5-5.5 9.5-5.500s8 1.5 9.5 5.500z" fill="#a9714a" /><circle cx="12" cy="3.8" r="1.7" fill={BROWN} /></>
const Sprout = () => <><path d="M12 23c0-5-.3-8 .2-13" fill="none" stroke={DARK} strokeWidth="1.9" strokeLinecap="round" /><path d="M12.2 11C5 12 2 8 1.5 2.5 8 2.5 12 5 12.2 11z" fill={GREEN} /><path d="M12.2 13.500c0-5.5 3.5-8.5 10-8.5 0 6-3.5 9.5-10 8.500z" fill="#6fbf7f" /><path d="M12.2 11C9.5 8 6.5 5.5 4 4.500M12.2 13.500c2-3 4.5-5 7.5-6.5" fill="none" stroke={DARK} strokeWidth=".7" strokeLinecap="round" /></>
const Butterfly = () => <><path d="M12 12C9 3 1 3 2.5 9c.8 3 5 4 9.5 3zM12 12c3-9 11-9 9.5-3-.8 3-5 4-9.5 3z" fill={GOLD} /><path d="M12 12c-5 0-7.5 3-6 6s5 1 6-6zM12 12c5 0 7.5 3 6 6s-5 1-6-6z" fill={ORANGE} /><path d="M12 8v10M12 8c-.5-2-1.5-3-3-3.500M12 8c.5-2 1.5-3 3-3.5" fill="none" stroke={BROWN} strokeWidth="1.2" strokeLinecap="round" /></>

/** 名稱旁邊的小東西。 */
const CHARMS: Record<FestivalKind, ReactNode> = { newyear: <Burst />, spring: <Lantern />, lantern: <Bowl />, dragon: <Zongzi />, moon: <Moon />, halloween: <Pumpkin />, christmas: <Tree />, solstice: <Flake />, budding: <Sprout /> }

/** 首頁的大圖，200 × 104，底邊貼著搜尋。 */
const ART: Record<FestivalKind, (mark: string) => ReactNode> = {
  newyear: (mark) => <>
    <Put x={2} y={10} size={48} sway><Burst color={ROSE} /></Put><Put x={74} y={0} size={40} sway><Burst /></Put><Put x={146} y={6} size={52} sway><Burst color={SKY} /></Put>
    <text x="100" y="96" textAnchor="middle" fontSize="58" fontWeight="800" letterSpacing="-1" fill="var(--accent)">{mark}</text>
  </>,
  spring: (mark) => <>
    <path d="M0 26C34 30 58 14 74 0" fill="none" stroke={BROWN} strokeWidth="3.5" strokeLinecap="round" /><path d="M36 22c8 6 12 12 14 20" fill="none" stroke={BROWN} strokeWidth="2.5" strokeLinecap="round" />
    <Put x={16} y={13} size={22}><Blossom /></Put><Put x={41} y={34} size={18}><Blossom /></Put><Put x={52} y={3} size={16}><Blossom /></Put>
    <path d="M100 8l46 46-46 46-46-46z" fill={RED} /><path d="M100 16l38 38-38 38-38-38z" fill="none" stroke={GOLD} strokeWidth="2" />
    <text x="100" y="68" textAnchor="middle" fontSize="38" fontWeight="700" fill={CREAM} style={{ fontFamily: '"DFKai-SB", "BiauKai", "Kaiti TC", serif' }}>{mark}</text>
    <Put x={146} y={0} size={52} sway><Lantern /></Put>
  </>,
  lantern: () => <>
    <Put x={2} y={0} size={46} sway><Lantern /></Put><Put x={154} y={0} size={42} sway><Lantern /></Put>
    <path d="M86 24c-5-6 5-9 0-16M102 20c-5-6 5-9 0-16M118 24c-5-6 5-9 0-16" fill="none" stroke="var(--muted)" strokeWidth="2.2" strokeLinecap="round" opacity=".55" />
    <Put x={60} y={16} size={84}><Bowl /></Put><path d="M52 103h100" stroke="var(--line)" strokeWidth="3" strokeLinecap="round" />
  </>,
  dragon: () => <>
    <path d="M10 5h180" stroke={BROWN} strokeWidth="3.5" strokeLinecap="round" />
    <Put x={14} y={5} size={62} sway><Zongzi /></Put><Put x={68} y={5} size={84} sway><Zongzi /></Put><Put x={142} y={5} size={54} sway><Zongzi /></Put>
    <path d="M0 98q12.5-8 25 0t25 0 25 0 25 0 25 0 25 0 25 0 25 0" fill="none" stroke={SKY} strokeWidth="3.5" strokeLinecap="round" />
  </>,
  moon: () => <>
    <Put x={56} y={0} size={104}><Moon /></Put><Put x={82} y={50} size={54} sway><Bunny /></Put>
    <g fill="none" stroke={SKY} strokeWidth="3.5" strokeLinecap="round" opacity=".8"><path d="M6 44h30a8 8 0 1 0-8-8M16 54h40" /><path d="M194 74h-34a7 7 0 1 1 7-7M184 84h-34" /></g>
  </>,
  halloween: () => <>
    <Put x={6} y={16} size={58} sway><Ghost /></Put><Put x={62} y={16} size={90}><Pumpkin /></Put><Put x={150} y={56} size={46}><Pumpkin /></Put>
    <path d="M150 22c5-9 11-9 14-3 2-3 5-3 7 0 3-6 9-6 14 3-5-2-8-1-10 3-3-3-5-3-7.5 1-2.5-4-4.5-4-7.5-1-2-4-5-5-10-3z" fill="#6d5fa5" />
  </>,
  christmas: () => <>
    <g fill={SKY}><circle cx="16" cy="18" r="3" /><circle cx="42" cy="42" r="2.2" /><circle cx="60" cy="10" r="2.5" /><circle cx="146" cy="14" r="2.5" /><circle cx="170" cy="38" r="3" /><circle cx="190" cy="12" r="2.2" /></g>
    <Put x={52} y={0} size={104}><Tree /></Put><Put x={14} y={58} size={46} sway><Gift color={RED} band={GOLD} /></Put><Put x={146} y={66} size={38} sway><Gift color={SKY} band={CREAM} /></Put>
  </>,
  solstice: () => <>
    <Put x={4} y={8} size={34} sway><Flake /></Put><Put x={40} y={42} size={18} sway><Flake /></Put><Put x={162} y={0} size={26} sway><Flake /></Put>
    <path d="M90 15c-5-5 5-8 0-14M108 15c-5-5 5-8 0-14" fill="none" stroke="var(--muted)" strokeWidth="2.2" strokeLinecap="round" opacity=".55" />
    <Put x={54} y={14} size={90}><Pot /></Put><Put x={142} y={56} size={54}><Bowl /></Put>
  </>,
  budding: () => <>
    <circle cx="150" cy="104" r="42" fill={GOLD} opacity=".9" clipPath="inset(0 0 42px 0)" />
    <path d="M150 52v-12M178 60l7-10" stroke={GOLD} strokeWidth="3.5" strokeLinecap="round" />
    <Put x={52} y={14} size={84} sway><Sprout /></Put><Put x={12} y={58} size={42}><Sprout /></Put><Put x={26} y={8} size={34} sway><Butterfly /></Put>
    <path d="M2 102c40-7 150-7 196 0" fill="none" stroke={BROWN} strokeWidth="4" strokeLinecap="round" />
  </>,
}

/** 這個人今天看得到的佈置；關掉了或沒有節日就是 null。 */
export function useFestival() {
  const { display } = useLook()
  return display.festive ? festivalOn(clock().today) : null
}

/** 標誌與名稱旁邊的小東西。 */
export function Charm() {
  const festival = useFestival(), { brand } = useLook()
  // 公司有自己的名稱時，左側欄很窄，寧可留給名稱。
  return festival && <svg className="charm" data-named={!!brand.name} data-festival={festival.kind} viewBox="0 0 24 24" width="20" height="20" aria-hidden>{CHARMS[festival.kind]}</svg>
}

/** 首頁最上面的日期；過節時多一句祝福和一張圖，按了圖換下一句。 */
export function FestiveDate({ text }: { text: string }) {
  const festival = useFestival()
  const [turn, setTurn] = useState(0)
  if (!festival) return <p className="hint">{text}</p>
  return (
    <>
      <p className="hint">{text}<span className="wish" aria-live="polite">{festival.wishes[turn % festival.wishes.length]}</span></p>
      <button type="button" className="festive" data-festival={festival.kind} aria-label={`${festival.name}的圖，按一下換一句祝福`} title="按一下換一句祝福" onClick={() => setTurn(turn + 1)}>
        {/* 換了 key 就重新動一次。 */}
        <svg key={turn} viewBox="0 0 200 104" aria-hidden>{ART[festival.kind](festival.mark)}
          {turn > 0 && <g className="confetti">{[RED, GOLD, SKY, GREEN, ROSE, ORANGE, GOLD, SKY].map((color, i) => <rect key={i} x={98} y={50} width="5" height="8" rx="1" fill={color} style={{ '--dx': `${(i - 3.5) * 27}px`, '--dy': `${-34 - (i % 3) * 10}px` } as CSSProperties} />)}</g>}
        </svg>
      </button>
    </>
  )
}
