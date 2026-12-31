import type { ReactNode } from 'react'

/** 每一關畫一張小圖，不必讀字就知道要做什麼。 */
const line = (x: number, y: number, w: number, c = 'dim') => <rect key={`${x} ${y} ${c}`} className={c} x={x} y={y} width={w} height="5" rx="2.5" />
const grid = (x: number, y: number, w: number, h: number, rows: number, cols: number) => (
  <g className="frame"><rect x={x} y={y} width={w} height={h} rx="4" />
    <path d={[...Array.from({ length: rows - 1 }, (_, i) => `M${x} ${y + (h / rows) * (i + 1)}h${w}`), ...Array.from({ length: cols - 1 }, (_, i) => `M${x + (w / cols) * (i + 1)} ${y}v${h}`)].join('')} /></g>
)
const PICS: ReactNode[] = [
  <>{grid(22, 10, 76, 48, 4, 3)}<rect className="on" x="47.5" y="34" width="25" height="12" /><path className="pen" d="M72 52 88 36l5 5-16 16-7 2z" /></>,
  <>{line(24, 14, 30)}<rect className="blue" x="66" y="9" width="32" height="14" rx="7" />{line(24, 32, 24)}<rect className="orange" x="66" y="27" width="32" height="14" rx="7" />{line(24, 50, 28)}<rect className="green" x="66" y="45" width="32" height="14" rx="7" /></>,
  <>{line(20, 14, 44)}<rect className="soft" x="16" y="26" width="58" height="14" rx="4" />{line(20, 30.5, 36, 'on')}{line(20, 50, 40)}<circle className="lens" cx="86" cy="30" r="12" /><path className="lens" d="m95 39 9 10" /></>,
  <>{grid(12, 14, 38, 40, 4, 2)}{grid(70, 14, 38, 40, 4, 2)}<path className="link" d="M50 39C60 39 60 29 70 29" /><circle className="on" cx="50" cy="39" r="3.5" /><circle className="on" cx="70" cy="29" r="3.5" /></>,
  <>{grid(10, 20, 52, 28, 3, 5)}<path className="link" d="M67 34h13m-5-5 5 5-5 5" />{line(88, 10, 22, 'on')}{line(88, 20, 22, 'on')}{line(88, 30, 22, 'on')}{line(88, 40, 22, 'on')}{line(88, 50, 22, 'on')}</>,
  <><rect className="blue" x="14" y="36" width="9" height="20" rx="2" /><rect className="blue" x="26" y="24" width="9" height="32" rx="2" /><rect className="blue" x="38" y="12" width="9" height="44" rx="2" /><rect className="green" x="56" y="14" width="24" height="8" rx="4" /><rect className="orange" x="66" y="28" width="30" height="8" rx="4" /><rect className="green" x="82" y="42" width="24" height="8" rx="4" /></>,
  <><rect className="soft" x="14" y="16" width="52" height="36" rx="6" /><text x="40" y="40" textAnchor="middle">3 × 5</text><path className="lens" d="M82 32v-7a9 9 0 0 1 18 0v7" /><rect className="on" x="77" y="32" width="28" height="22" rx="4" /></>,
  <><circle className="green" cx="34" cy="24" r="9" /><path className="green" d="M18 54a16 16 0 0 1 32 0z" /><circle className="blue" cx="60" cy="28" r="7" /><path className="blue" d="M52 54a13 13 0 0 1 21 0z" /><path className="soft" d="M74 8h30a5 5 0 0 1 5 5v12a5 5 0 0 1-5 5H86l-8 7v-7h-4a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5z" />{line(78, 16, 22, 'on')}</>,
  <><path className="lens" d="M44 14h32v14a16 16 0 0 1-32 0zM44 18H34a10 10 0 0 0 11 14M76 18h10a10 10 0 0 1-11 14M60 44v8M48 56h24" /><path className="on" d="m60 18 3 6 6 .8-4.500 4.200 1.200 6L60 32l-5.700 3 1.200-6L51 24.800l6-.8z" /></>,
  <>{grid(8, 8, 26, 18, 3, 2)}{grid(8, 36, 26, 18, 3, 2)}{grid(38, 22, 26, 18, 3, 2)}<path className="link" d="M68 31h13m-5-5 5 5-5 5" /><rect className="soft" x="86" y="12" width="28" height="42" rx="5" />{line(91, 20, 18, 'on')}{line(91, 31, 18, 'on')}{line(91, 42, 18, 'on')}</>,
]
export const LevelPic = ({ no }: { no: number }) => <svg className="practice-pic" viewBox="0 0 120 68" aria-hidden>{PICS[no - 1]}</svg>
