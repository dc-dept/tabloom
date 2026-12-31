import type { ViewKind } from '../../shared/types.ts'
import { Across } from './Across.tsx'
import { Calendar } from './Calendar.tsx'
import { Chart } from './Chart.tsx'
import { Gallery } from './Gallery.tsx'
import { Board } from './LaneBoard.tsx'
import type { Layout } from './layout.ts'
import { Overview } from './Overview.tsx'
import { Timeline } from './Timeline.tsx'
import { Wide } from './Wide.tsx'

/** 新增一種檢視時，在這裡登記就會出現在選單裡。 */
export const LAYOUTS: Partial<Record<ViewKind, Layout>> = {
  chart: {
    label: '圖表', hint: '長條、折線、像 Excel 的對照表', summary: true, by: '依哪個欄位分類',
    kinds: ['select', 'person', 'link', 'date', 'datetime', 'checkbox', 'text', 'number'], paper: 'portrait', component: Chart,
  },
  wide: {
    label: '寬表', also: '橫著排、排班', hint: '像 Excel 橫著排，直接在格子裡填', kinds: [], by: '', free: '', summary: true, own: true, paper: 'landscape', component: Wide,
  },
  overview: { label: '報告', hint: '數字、圖和清單放在同一頁', kinds: [], by: '', free: '', page: true, component: Overview },
  across: { label: '跨表畫面', hint: '把連在一起的好幾張表合成一個畫面', kinds: [], by: '', free: '', page: true, drafts: true, component: Across },
  kanban: {
    label: '看板', hint: '依狀態分成幾欄，拖曳卡片就改狀態；也能再依負責人分排', kinds: ['select'], by: '照什麼分欄',
    starter: { name: '狀態', kind: 'select', options: ['待處理', '進行中', '已完成'] }, component: Board,
  },
  calendar: {
    label: '日曆', hint: '放在月曆上，拖曳就能改日期', kinds: ['date', 'datetime'], by: '依哪個日期欄位排列',
    starter: { name: '日期', kind: 'date' }, paper: 'landscape', tucks: true, component: Calendar,
  },
  timeline: {
    label: '時間軸', also: '甘特圖', hint: '從開始畫到結束，看時間有沒有重疊', kinds: ['date', 'datetime'], by: '從哪天開始',
    starter: { name: '開始日', kind: 'date' }, paper: 'landscape', tucks: true, component: Timeline,
  },
  gallery: {
    label: '圖庫', hint: '每筆一張卡片，看照片找東西', kinds: ['image', 'text', 'longtext'], by: '照片放在哪一欄',
    free: '不放圖片', cards: true, starter: { name: '照片', kind: 'image' }, paper: 'portrait', component: Gallery,
  },
}
