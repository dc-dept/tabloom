/** 系統導讀的章節，依走的順序；走完哪幾章記在帳號上。 */
export const CHAPTERS = {
  look: '認識畫面', find: '找資料', edit: '填資料、改資料', build: '建立表格與欄位', links: '表格之間的關聯',
  views: '換個樣子看', remind: '提醒與把關', share: '分享與權限', out: '帶出去、接上 AI', admin: '系統管理',
} as const
export type Chapter = keyof typeof CHAPTERS

/** 停在哪一章的第幾步，從 0 算。 */
export interface TourAt { chapter: Chapter; n: number }
/** 每一章看過幾次、下次從哪裡接著看。只給本人看，不拿來比較人。 */
export interface TourProgress { times: Partial<Record<Chapter, number>>; at?: TourAt | null }

/** 動手練習的哪幾關在練這一章；看過不等於會做，這幾關都過了才算會做。沒有列的章節只有看的。 */
export const PRACTISED: Partial<Record<Chapter, number[]>> = { edit: [1], build: [2], find: [3], links: [4], views: [5, 6], remind: [7], share: [8] }
