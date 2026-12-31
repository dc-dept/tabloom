import type { ReactNode } from 'react'
import type { Pic } from '../../../shared/learn/templates.ts'

// 每種功能一張小圖。顏色全部用佈景的變數，淺色、深色和公司主色都跟著變。

type Box = [x: number, y: number, w: number, h: number, look?: string]
const boxes = (...all: Box[]) => all.map(([x, y, width, height, look = 'soft'], i) => <rect key={i} {...{ x, y, width, height }} rx={Math.min(2.5, height / 2)} className={look} />)
const line = (d: string, look = 'rule') => <path d={d} className={look} />
/** 一張表：幾欄幾列的淡淡格線。 */
const sheet = (rows: number[] = [12, 24, 36, 48, 60]) => <>{boxes([8, 6, 104, 8, 'head'])}{rows.map((y) => <g key={y}>{line(`M8 ${y + 10}H112`)}</g>)}</>
const cells = (x: number, w: number, look = 'dim') => boxes(...[19, 31, 43, 55].map((y, i): Box => [x, y, w - (i % 2) * 6, 4, look]))

const PICS: Record<Pic, ReactNode> = {
  gantt: <>{line('M34 6V66M60 6V66M86 6V66')}{boxes([10, 10, 44, 8, 'main'], [38, 24, 34, 8, 'warm'], [62, 38, 34, 8, 'main'])}{line('M54 14H60V20H46V24M72 28H80V38', 'arrow')}<path d="M98 50l6 6-6 6-6-6z" className="main" />{line('M96 42H98V50', 'arrow')}</>,
  lanes: <>{line('M8 24H112M8 48H112')}{boxes([28, 8, 30, 9, 'main'], [70, 8, 26, 9, 'warm'], [40, 32, 44, 9, 'warm'], [28, 56, 20, 9, 'main'], [60, 56, 42, 9, 'main'], [8, 10, 12, 4, 'dim'], [8, 34, 12, 4, 'dim'], [8, 58, 12, 4, 'dim'])}</>,
  kanban: <>{boxes([8, 6, 32, 60, 'pane'], [44, 6, 32, 60, 'pane'], [80, 6, 32, 60, 'pane'], [12, 10, 16, 3, 'dim'], [48, 10, 16, 3, 'dim'], [84, 10, 16, 3, 'dim'], [12, 18, 24, 13, 'warm'], [12, 35, 24, 13, 'warm'], [48, 18, 24, 13, 'main'], [84, 18, 24, 13], [84, 35, 24, 13])}</>,
  calendar: <>{boxes([8, 6, 104, 8, 'head'])}{line('M8 31H112M8 48H112M8 65H112M8 14V65M34 14V65M60 14V65M86 14V65M112 14V65')}{boxes([12, 20, 44, 7, 'main'], [64, 37, 18, 7, 'warm'], [38, 54, 70, 7, 'main'])}</>,
  gallery: <>{[8, 44, 80].map((x, i) => <g key={x}>{boxes([x, 10, 32, 36, i === 1 ? 'warm' : 'main'], [x, 50, 24, 4, 'dim'], [x, 57, 16, 4, 'dim'])}<path d={`M${x + 3} 42l9-12 6 7 5-5 6 10z`} className="paper" /><circle cx={x + 24} cy="19" r="3.5" className="paper" /></g>)}</>,
  bars: <>{line('M10 64H112')}{boxes([16, 30, 9, 34, 'main'], [27, 40, 9, 24, 'warm'], [46, 14, 9, 50, 'main'], [57, 24, 9, 40, 'warm'], [76, 38, 9, 26, 'main'], [87, 20, 9, 44, 'warm'])}</>,
  line: <>{line('M10 64H112M10 40H112M10 16H112')}{line('M12 52L36 34L60 42L84 18L108 24', 'stroke')}{line('M12 60L36 54L60 28L84 46L108 40', 'stroke two')}</>,
  pivot: <>{boxes([8, 6, 104, 10, 'head'], [8, 16, 24, 50, 'pane'], [38, 22, 14, 8], [64, 22, 14, 8, 'main'], [90, 22, 14, 8], [38, 38, 14, 8, 'main'], [64, 38, 14, 8], [90, 38, 14, 8, 'warm'], [38, 54, 14, 8], [64, 54, 14, 8], [90, 54, 14, 8, 'main'])}</>,
  report: <>{boxes([8, 6, 32, 18, 'pane'], [44, 6, 32, 18, 'pane'], [80, 6, 32, 18, 'pane'], [13, 12, 16, 7, 'main'], [49, 12, 12, 7, 'warm'], [85, 12, 20, 7, 'main'], [8, 28, 62, 38, 'pane'], [74, 28, 38, 38, 'pane'], [16, 46, 8, 16, 'main'], [30, 36, 8, 26, 'main'], [44, 42, 8, 20, 'main'], [80, 36, 26, 4, 'dim'], [80, 45, 20, 4, 'dim'], [80, 54, 24, 4, 'dim'])}</>,
  form: <>{boxes([24, 4, 72, 64, 'pane'], [32, 10, 24, 4, 'dim'], [32, 17, 56, 9, 'paper'], [32, 31, 18, 4, 'dim'], [32, 38, 56, 9, 'paper'], [32, 53, 26, 10, 'main'])}</>,
  across: <>{boxes([8, 6, 40, 24, 'pane'], [72, 6, 40, 24, 'pane'], [13, 11, 22, 4, 'main'], [13, 20, 28, 4, 'dim'], [77, 11, 22, 4, 'warm'], [77, 20, 28, 4, 'dim'], [22, 42, 76, 26, 'pane'], [28, 48, 28, 4, 'main'], [62, 48, 28, 4, 'warm'], [28, 58, 24, 4, 'main'], [62, 58, 24, 4, 'warm'])}{line('M28 30V36H60V42M92 30V36H60', 'arrow')}</>,
  group: <>{boxes([8, 6, 104, 10], [12, 9, 22, 4, 'main'], [94, 9, 14, 4, 'main'], [20, 21, 48, 4, 'dim'], [20, 30, 40, 4, 'dim'], [8, 40, 104, 10], [12, 43, 28, 4, 'warm'], [94, 43, 14, 4, 'warm'], [20, 55, 44, 4, 'dim'], [20, 63, 36, 4, 'dim'])}</>,
  remind: <>{sheet()}{cells(14, 40)}{cells(64, 24)}<circle cx="103" cy="14" r="9" className="warm" /><text x="103" y="18" className="sign">3</text></>,
  mark: <>{sheet()}{cells(14, 34)}{boxes([58, 17, 24, 8], [58, 29, 24, 8, 'bad'], [58, 41, 24, 8], [58, 53, 24, 8, 'bad'])}{cells(90, 16)}</>,
  calc: <>{sheet()}{cells(14, 28)}{boxes([52, 19, 56, 5], [52, 31, 56, 5], [52, 43, 56, 5], [52, 55, 56, 5], [52, 19, 44, 5, 'main'], [52, 31, 22, 5, 'main'], [52, 43, 54, 5, 'warm'], [52, 55, 34, 5, 'main'])}</>,
  link: <>{boxes([6, 8, 44, 56, 'pane'], [70, 8, 44, 56, 'pane'], [12, 16, 30, 8, 'main'], [12, 32, 26, 4, 'dim'], [12, 44, 30, 4, 'dim'], [76, 16, 30, 6, 'warm'], [76, 32, 30, 6, 'warm'], [76, 48, 30, 6, 'warm'])}{line('M42 20H76M42 20C60 20 58 35 76 35M42 20C62 20 56 51 76 51', 'arrow')}</>,
  wide: <>{sheet()}{line('M30 6V70M46 6V70M62 6V70M78 6V70M94 6V70')}{boxes(...[19, 31, 43, 55].flatMap((y, r) => [33, 49, 65, 81, 97].map((x, c): Box => [x, y, 10, 4, (r + c) % 3 ? 'main' : 'warm'])))}</>,
  clip: <>{[[22, 'main'], [66, 'warm']].map(([x, look]) => <g key={x}><path d={`M${x} 8h20l12 12v44h-32z`} className="pane" />{boxes([Number(x) + 6, 30, 20, 4, 'dim'], [Number(x) + 6, 38, 16, 4, 'dim'], [Number(x) + 6, 48, 20, 9, String(look)])}</g>)}</>,
  doc: <>{boxes([8, 14, 48, 44, 'pane'], [14, 22, 30, 4, 'dim'], [14, 33, 34, 6, 'main'], [14, 46, 26, 4, 'dim'])}<path d="M78 10h20l12 12v40H78z" className="pane" />{boxes([84, 28, 20, 4, 'dim'], [84, 36, 16, 4, 'dim'], [84, 46, 20, 8, 'warm'])}{line('M50 36H74M69 31l5 5-5 5', 'arrow')}</>,
  stars: <>{[16, 36, 56].map((y, r) => <g key={y}>{boxes([8, y - 2, 26, 5, 'dim'])}{[0, 1, 2, 3, 4].map((i) => <path key={i} transform={`translate(${48 + i * 14} ${y})`} d="M0-6l1.8 3.9 4.2.5-3.1 2.9.8 4.2L0 3.4l-3.7 2.1.8-4.2L-6-1.6l4.2-.5z" className={i < 5 - r ? 'warm' : 'soft'} />)}</g>)}</>,
  approve: <>{boxes([14, 10, 92, 24, 'pane'], [22, 18, 24, 8], [66, 18, 30, 8, 'warm'], [22, 46, 34, 16, 'main'], [64, 46, 34, 16])}{line('M50 22H62M58 18l4 4-4 4', 'arrow')}{line('M32 54l5 5 9-10', 'stroke paper-line')}{line('M77 50l8 8M85 50l-8 8', 'stroke')}</>,
  bell: <>{boxes([8, 22, 36, 24, 'pane'], [14, 30, 24, 8, 'main'])}{line('M46 34H66M61 29l5 5-5 5', 'arrow')}<path d="M92 12c-9 0-13 7-13 15v11l-5 7h36l-5-7V27c0-8-4-15-13-15zM87 49a5 5 0 0 0 10 0z" className="warm" /></>,
  chat: <>{boxes([8, 8, 66, 22, 'pane'], [46, 40, 66, 22, 'main'], [15, 14, 44, 4, 'dim'], [15, 21, 30, 4, 'dim'], [54, 46, 46, 4, 'paper'], [54, 53, 28, 4, 'paper'])}<path d="M16 30v7l8-7zM104 62v7l-8-7z" className="pane" /></>,
  block: <>{line('M8 58H112')}{boxes([12, 20, 56, 13, 'main'], [50, 38, 56, 13, 'bad'], [50, 14, 18, 44])}{boxes([12, 20, 56, 13, 'main'], [50, 38, 56, 13, 'bad'])}</>,
}

export const Sketch = ({ pic }: { pic: Pic }) => <svg className="sketch" viewBox="0 0 120 72" aria-hidden>{PICS[pic]}</svg>
