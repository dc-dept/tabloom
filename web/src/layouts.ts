import type { ViewKind } from '../../shared/types.ts'
import { Calendar } from './Calendar.tsx'
import { Kanban } from './Kanban.tsx'
import type { Layout } from './layout.ts'

/** 新增一種檢視時，在這裡登記就會出現在選單裡。 */
export const LAYOUTS: Partial<Record<ViewKind, Layout>> = {
  kanban: {
    label: '看板', hint: '依狀態分成幾欄，拖曳卡片就能改狀態', kinds: ['select'], by: '依哪個單選欄位分欄',
    starter: { name: '狀態', kind: 'select', options: ['待處理', '進行中', '已完成'] }, component: Kanban,
  },
  calendar: {
    label: '日曆', hint: '依日期放在月曆上，拖曳就能改日期', kinds: ['date', 'datetime'], by: '依哪個日期欄位排列',
    starter: { name: '日期', kind: 'date' }, component: Calendar,
  },
}
