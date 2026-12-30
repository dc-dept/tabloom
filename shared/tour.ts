/** 系統導讀的章節，依走的順序；走完哪幾章記在帳號上。 */
export const CHAPTERS = {
  look: '認識畫面', find: '找資料', edit: '填資料、改資料', build: '建立表格與欄位', links: '表格之間的關聯',
  views: '換個樣子看', remind: '提醒與把關', share: '分享與權限', out: '帶出去、接上 AI', admin: '系統管理',
} as const
export type Chapter = keyof typeof CHAPTERS
