// 使用狀況只記「哪個功能、幾次、多久」，不記是誰，也不記表格名稱與內容。

/** 停留的畫面。 */
export const SCREENS: Record<string, string> = {
  welcome: '第一次進來的畫面', home: '首頁', grid: '表格', across: '跨表畫面', kanban: '看板', calendar: '日曆', chart: '圖表', overview: '報告', timeline: '時間軸', gallery: '圖庫', form: '表單', paste: '貼上資料', ask: '問問看', find: '找所有表格', todo: '要處理的', links: '系統對接', relations: '表格之間的關係', bom: '一層一層展開', platform: '平台總覽',
}

/** 打開後要做完才算數的功能；沒做完的比例高，表示卡住了。 */
export const TASKS: Record<string, string> = {
  import: '放進清單（貼上、匯入）', books: '一次搬好幾份 Excel', relocate: '搬到另一個資料庫', table: '從頭建立表格', template: '從範本開始', samples: '清掉範本的範例', again: '回到範本原樣', field: '新增欄位', view: '建立看板、日曆、圖表、表單', remind: '設定提醒', teams: '送到 Teams', delivery: '定時送出報告', watch: '訂閱變更', check: '定期確認內容', sign: '在表上貼告示', stage: '草稿與正式', gate: '修改要先經過同意', 'ask-people': '請每個人確認自己的資料', answer: '本人確認自己的資料', report: '說這筆有錯', comment: '在一筆資料上留言', rule: '避免重複與撞期', automate: '自動化', made: '把內容整理成欄位', invite: '邀請同事', ask: '問問看',
}

/** 按一下就完成的功能，值是按鈕上的 data-guide 或 data-use。 */
export const CLICKS: Record<string, string> = {
  add: '新增一筆', next: '做好了，排下一次', filter: '篩選', sort: '排序', group: '分組', hide: '隱藏欄位', undo: '復原', say: '用說的改', download: '下載 Excel 檔', print: '列印', practice: '動手練習', help: '怎麼用',
  narrow: '縮小範圍的條件', gain: '「還能幫你」的建議', 'gain-close': '關掉「還能幫你」', 'welcome-paste': '第一次進來：貼上我的清單', 'welcome-example': '第一次進來：用範例試', 'welcome-template': '第一次進來：挑範本', 'welcome-skip': '第一次進來：先看現有的表格',
}

/** 請求帶著它，說出現在開著哪些功能（「代號.這次打開的編號」，逗號隔開），同一次打開做完幾步才不會算成好幾次。 */
export const DOING = 'x-doing'

/** 畫面可以回報的事；完成與失敗由伺服器自己數。 */
export const REPORTABLE = new Set([
  ...Object.keys(SCREENS).map((k) => `screen.${k}`), ...Object.keys(TASKS).map((k) => `open.${k}`), ...Object.keys(CLICKS).map((k) => `click.${k}`),
])

/** 新使用者是第一天；其他人依能不能修改資料分成維護的人與來查的人。 */
export type Who = 'new' | 'keeper' | 'reader'
export const WHO: Record<Who, string> = { new: '第一天使用的人', keeper: '維護資料的人', reader: '只查資料的人' }

export interface UsageItem { event: string; n: number; seconds: number }
/** week 是最近 7 天，before 是再往前 7 天，n 與 seconds 是最近 30 天。 */
export interface UsageRow extends UsageItem { who: Who; week: number; before: number }
export interface UsageReport { rows: UsageRow[] }
