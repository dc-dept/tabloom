import type { ViewKind } from '../../shared/types.ts'
import { Across } from './Across.tsx'
import { Calendar } from './Calendar.tsx'
import { Chart } from './Chart.tsx'
import { Gallery } from './Gallery.tsx'
import { Kanban } from './Kanban.tsx'
import type { Layout } from './layout.ts'
import { Overview } from './Overview.tsx'
import { Timeline } from './Timeline.tsx'

/** 新增一種檢視時，在這裡登記就會出現在選單裡。 */
export const LAYOUTS: Partial<Record<ViewKind, Layout>> = {
  chart: {
    label: '圖表', hint: '長條、折線、對照表（像 Excel），看每一類有幾筆、合計多少', summary: true, by: '依哪個欄位分類',
    kinds: ['select', 'person', 'link', 'date', 'datetime', 'checkbox', 'text', 'number'], paper: 'portrait', component: Chart,
  },
  overview: { label: '報告', hint: '把數字、圖和清單放在同一頁，打開就是最新的，也能印出來或存成 PDF', kinds: [], by: '', free: '', page: true, component: Overview },
  across: { label: '跨表畫面', hint: '把連在一起的好幾張表，挑欄位合成一個畫面，也能加總、分組與下載', kinds: [], by: '', free: '', page: true, drafts: true, component: Across },
  kanban: {
    label: '看板', hint: '依狀態分成幾欄，把卡片移到別欄就改好狀態', kinds: ['select'], by: '照什麼分欄',
    starter: { name: '狀態', kind: 'select', options: ['待處理', '進行中', '已完成'] }, component: Kanban,
  },
  calendar: {
    label: '日曆', hint: '依日期放在月曆上，拖曳就能改日期', kinds: ['date', 'datetime'], by: '依哪個日期欄位排列',
    starter: { name: '日期', kind: 'date' }, paper: 'landscape', component: Calendar,
  },
  timeline: {
    label: '時間軸', also: '甘特圖', hint: '從開始到結束畫成橫條，看進度、看誰的時間撞在一起', kinds: ['date', 'datetime'], by: '從哪天開始',
    starter: { name: '開始日', kind: 'date' }, paper: 'landscape', component: Timeline,
  },
  gallery: {
    label: '圖庫', hint: '每筆一張卡片，可以顯示照片，適合設備、產品與樣品', kinds: ['image', 'text', 'longtext'], by: '照片放在哪一欄',
    free: '不放圖片', cards: true, starter: { name: '照片', kind: 'image' }, paper: 'portrait', component: Gallery,
  },
}
