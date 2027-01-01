import type { Chapter } from '../../../shared/learn/tour.ts'
import type { ViewKind } from '../../../shared/types.ts'
import { ACCOUNT, ADD_VIEW, chaptersFor, DATABASE, DIALOG, doorsOf, head, INVITE, ITEM, MENU, POPOVER, ROW, viewOf, type Step, type Who } from './chapters.ts'
import { doneText } from '../row/next.ts'

const NEW = '.side-menu[data-use=new-table] > button'
/** 按了某個選項才會打開的視窗。 */
const menu = (item: string, title: string, text: string): Step => ({ open: [MENU, `${ITEM}${item}`], at: DIALOG, title, text })
const account = (item: string, title: string, text: string): Step => ({ go: 'list', open: [...ACCOUNT, `${ITEM}${item}`], at: DIALOG, title, text })
const layout = (item: string, title: string, text: string): Step => ({ open: [...ADD_VIEW, `.popover.layouts button::${item}`], at: DIALOG, title, text })
/** 已經有這種畫面就打開它，沒有就看怎麼加。 */
const viewing = (who: Who, kinds: ViewKind[], has: Omit<Step, 'go'>, none: Step): Step => {
  const go = kinds.map((k) => viewOf(who, k)).find((v) => v)
  return go ? { go, ...has } : none
}
/** 放照片、附檔案：有這種欄位就打開第一筆，沒有就先加一欄。 */
const holding = ({ table }: Who, kind: 'image' | 'file', name: string, text: string): Step => {
  const field = table.fields.find((f) => f.kind === kind)
  return field ? { open: ROW, at: [`.panel [data-field=${JSON.stringify(field.name)}]`], title: `放在「${field.name}」`, text }
    : { open: ['[data-guide=add-field]'], at: DIALOG, title: `先加一欄，類型選「${name}」`, text: '加好以後，每一筆都能放。' }
}

/**
 * 「怎麼用」每一則按「帶我看」時圈哪裡。文字是章節裡已經有的步驟標題，或這裡另外寫的步驟；false 是這個人現在沒有。
 * 只要寫最後看到什麼，前面要按哪些由 `showFor` 照 `open` 一個一個圈出來。
 */
const SHOWS: Record<string, string | ((who: Who) => Step | false)> = {
  不知道在哪張表: '一次找遍每張表',
  想看一張還看不到的表: () => ({ go: 'find', at: ['.find .table-head'], title: '打那張表的名稱', text: '還沒開放給你的也會列出來，按「申請看這張表」就送出。' }),
  找一筆資料: () => ({ at: ['.search'], title: '在這裡打幾個字', text: '不必打完整，用空格隔開可以找得更準。' }),
  用一句話問: '用一句話問',
  同一件事大家的說法不一樣: () => menu('寫說明', '在那一欄寫下「也叫」', '例如「已下單也叫：成交、接單」。'),
  只看其中一部分: '只留要看的',
  看每一類有幾筆: '相同的排在一起',
  畫成圖給主管看: '圖表：看多少和變化',
  知道圖上哪些內容可以改: (who) => viewing(who, ['kanban', 'calendar', 'timeline', 'chart'], { at: ['.editable'], title: '按「哪些能改」', text: '有握把的能拖，有鎖頭的是自動算出來的。' },
    { open: ADD_VIEW, at: ['.popover.layouts'], title: '先挑一種圖', text: '看板、日曆、時間軸上面都有「哪些能改」。' }),
  每個月要交報告: '報告：數字和圖放一頁',
  固定把報告送給同事: (who) => viewing(who, ['overview'], { at: ['[data-guide~=deliver]', '.overview'], title: '從這裡定時送出', text: '選哪一天、幾點，送到 Teams 或 email。' },
    layout('報告', '先做一份報告', '做好後，報告上面就有「定時送到 Teams 或 email」。')),
  把好幾張表的內容放在一起看: () => layout('跨表畫面', '勾選要一起看的欄位', '內容永遠是最新的，不會另外存一份。'),
  '看工作排在哪幾天、有沒有撞到': '時間軸：也叫甘特圖',
  '像 Excel 寬表那樣填': '寬表：像 Excel 那樣填',
  在日曆上看哪天有什麼事: (who) => viewing(who, ['calendar'], { at: ['.calendar'], title: '每天有什麼事，一眼看到', text: '點一件事看內容，點空白的日子就新增。' }, layout('日曆', '挑日期的欄位', '有開始和結束的，會畫成跨好幾天。')),
  放照片: (who) => holding(who, 'image', '圖片', '拍照或選圖片，點小圖就放大。'),
  '附上規格書、合約這些檔案': (who) => holding(who, 'file', '附件', '選檔案放進來，點檔名就下載。'),
  用照片找東西: (who) => viewing(who, ['gallery'], { at: ['.gallery'], title: '每一筆一張照片', text: '叫不出名字，看照片也找得到。' }, { open: ADD_VIEW, at: ['.popover.layouts button::圖庫'], title: '選「圖庫」', text: '每一筆會變成一張有照片的卡片。' }),
  讓過期或重要的一眼看到: '重要的自動上色',
  數字顯示成金額或百分比: ({ table, cards }) => {
    const number = table.fields.find((f) => f.kind === 'number' && !f.primaryKey)
    return !!number && !cards && { open: [head(number)], at: [`${ITEM}顯示成金額`], title: '挑顯示的樣子', text: '只有樣子改變，資料本身不變。' }
  },
  '帶回 Excel': '下載成 Excel 檔',
  印在紙上: ({ phone }) => (phone ? { at: ['.toolbar [data-guide=print]'], title: '按「列印」', text: '只印內容，不會印出按鈕。' } : { open: ['[data-use=tools]'], at: ['.popover.menu [data-use=print]'], title: '按「列印」', text: '只印內容，不會印出按鈕。' }),
  '表格太多，清單很長': ({ table }) => ({ go: 'list', open: [`[aria-label=${JSON.stringify(`「${table.name}」的選項`)}]`], at: POPOVER, title: '把常用的釘在最上面', text: '釘選只有你的畫面會變。' }),
  '字太小、畫面太亮': '字太小、畫面太亮',
  '像電腦一樣，一列一列看': () => ({ at: ['.toolbar button::改看表格', '.toolbar button::改看卡片'], title: '從這裡換', text: '再按一次就換回來。' }),
  傳一筆給同事: '傳一筆給同事',
  在一筆資料上和同事討論: () => ({ open: ROW, at: ['.panel .comments'], title: '在這裡留言', text: '輸入 @ 挑一位同事，就會提醒對方。' }),
  看到有錯的資料: '看到有錯就說一聲',
  想修改內容: '想要能修改',
  看今天要處理什麼: '要處理的都在同一頁',
  新增或修改一筆: ({ table }) => (table.can.insert ? { open: ['[data-guide=add]'], at: ['.panel'], title: '填好按「新增」', text: '要改原本的，打開那一筆直接改。' } : { open: ROW, at: ['.panel'], title: '直接改，再按「儲存」', text: '改錯了按「復原」就變回來。' }),
  一次改好幾筆: '勾幾筆，一起改',
  '改錯了、刪錯了': '改錯了，按「復原」',
  那天這張表寫的是什麼: () => menu('回看某一天', '選日期，就看到那天的樣子', '只能看，不會改到現在的資料。'),
  請同事自己填: '表單：請同事自己填',
  請每個人確認自己的資料: () => menu('請每個人確認', '把連結傳給大家', '每個人先看到自己那幾筆，按一下就回覆。'),
  看有多少人在用我的資料: () => menu('大家在用你的資料', '每張表大概有多少人看', '只有大概的人數和部門，不會列出是誰。'),
  接手別人的表: '交給別人時，先看這一頁',
  讓大家知道內容是最新的: '誰負責、多久看一遍',
  告訴大家這張表先別用: () => menu('在表上貼告示', '選一種說法，貼到哪一天', '過了那天會自動拿掉。'),
  '做完一次，排下一次': ({ table }) => !!doneText(table) && { open: ROW, at: [`.panel button::${doneText(table)}`], title: '做完就按這裡', text: '選隔多久，日期就往後排。' },
  '狀態改了，自動通知或接著下一步': '狀態一改，自動通知',
  別人改了資料就通知我: '別人改了就通知我',
  快到期時提醒我: '快到期時提醒我',
  把手上的清單放進來: () => ({ go: 'list', open: [NEW, `${ITEM}貼上資料`], at: ['.paste'], title: '貼上或選檔案都可以', text: '先看過結果，再寫入。' }),
  '還沒有清單：從範本開始': () => ({ go: 'list', open: [NEW, `${ITEM}從範本開始`], at: DIALOG, title: '看小圖挑一個', text: '裡面有範例，可以先試再決定。' }),
  '值日、輪班：接著往下排': '值日、輪班接著排',
  '盤點、點名：核對一份名單': '盤點、點名',
  從頭建立一張表: () => ({ go: 'list', open: [NEW, `${ITEM}從空白開始`], at: DIALOG, title: '寫下每一筆要記什麼', text: '一欄記一種內容，之後還能再加。' }),
  '草稿、正式和測試區差在哪': '先當草稿，好了再公開',
  '好幾份 Excel 一起搬': () => ({ go: 'list', open: [NEW, `${ITEM}匯入 Excel`], at: DIALOG, title: '一次選好幾份檔案', text: '會照公式看出哪幾張表有關，你看過再搬。' }),
  多記一項內容: '多記一項內容',
  '改或刪欄位前，先看會影響誰': ({ table, phone, cards }) => {
    const field = table.fields.find((f) => !f.primaryKey && f.name !== table.labelField && !f.readonly)
    return phone ? menu('修改或刪除欄位', '先挑要改哪一欄', '刪之前會先列出誰在用。') : !!field && !cards && { open: [head(field)], at: [`${ITEM}刪除這一欄`], title: '按了還不會刪', text: '會先列出哪些畫面、報告在用。' }
  },
  把自由填寫的內容整理成欄位: '一大段話，整理成欄位',
  重要的內容要先問過才能改: '重要的表先經過同意',
  看表格怎麼連在一起: '一張圖看懂怎麼連',
  讓同事一起用: '邀請同事',
  決定誰看得到這張表: () => menu('誰看得到', '先選整張表，或其中一欄', '接著一個人一個人選，按「儲存」馬上生效。'),
  讓整個部門一起用: () => ({ go: 'list', open: INVITE, at: DIALOG, title: '分享給群組，整組都能用', text: '以後加進群組的人也看得到。' }),
  讓別的系統接進來: () => ({ go: 'list', open: DATABASE, at: [`${ITEM}系統對接`], title: '從這裡申請', text: '寫哪個系統、要用哪些表。核可後點通知就拿到金鑰。' }),
  '教 AI 照我的做法做': () => ({ go: 'list', open: ACCOUNT, at: [`${ITEM}教 AI 怎麼做`], title: '從這裡教它', text: '寫好先試用，每次修改都先給你看過。' }),
  讓我寫的程式把資料寫進來: () => ({ go: 'list', open: [...DATABASE, `${ITEM}讓程式寫入`], at: DIALOG, title: '替程式開一把金鑰', text: '選它能寫哪些表，複製下面的程式就能執行。' }),
  '讓我的 AI 助理查資料、幫忙改': '讓我的 AI 幫忙',
  '讓我的 AI 助理查資料': '讓我的 AI 幫忙',
  '讓公用的系統或 AI 讀資料': '給公司的系統或報表工具',
  '這張表很少用、不再用了': () => ({ open: [MENU], at: [`${ITEM}收進封存區`], title: '按「收進封存區」', text: '之後只能看，隨時可以拿回來。' }),
  整個資料庫都不再需要了: () => ({ go: 'list', open: [...DATABASE, `${ITEM}關於、停用這個資料庫`], at: ['dialog.dialog[open] button::停用'], title: '從這裡停用', text: '大家還看得到，也隨時可以恢復。' }),
  '看每個資料庫誰負責、有沒有問題': '平台總覽',
  '群組改名、加人或刪除': () => account('群組', '按人數，就能加人或移除', '看得到的資料馬上跟著變。'),
  '部門調整、合併或拆分': '部門合併或拆分',
  讓同事也當系統管理員: () => account('使用者', '在他的 email 旁邊設定', '只給信得過的人，隨時能取消。'),
  同事忘記密碼: () => account('使用者', '輸入他的 email，產生連結', '把連結傳給他，重新設定密碼。'),
}

/** 要按哪些，一個一個圈出來。標題留空的，畫面上寫什麼就說按什麼。 */
const clicks = (go: Step['go'], open: string[]): Step[] => open.flatMap((one, i) => (one.startsWith('?') ? [] : [{
  ...(go && { go }), open: open.slice(0, i), at: one === ROW[0] ? ['.cards .card || .grid tbody tr:has([aria-label^="打開「"]) || .grid tbody tr'] : [one],
  title: one === ROW[0] ? '打開一筆' : one === DATABASE[0] ? '按資料庫名稱旁的「⋯」' : one === ACCOUNT[0] ? '按你的名字' : '', text: '',
}]))

/** 按「帶我看」時走的步驟：先圈要按哪裡，最後才是那個畫面。沒有的就只有文字。 */
export function showFor(title: string, who: Who): { steps: Step[]; /** 和哪一章的步驟一樣，看完可以接著練那一章。 */ chapter?: Chapter } | null {
  const show = Object.hasOwn(SHOWS, title) ? SHOWS[title]! : null
  if (!show) return null
  const chapter = typeof show === 'string' ? chaptersFor(who).find((c) => c.steps.some((s) => s.title === show)) : undefined
  const last = typeof show === 'string' ? chapter?.steps.find((s) => s.title === show) : show(who)
  if (!last) return null
  // 還沒到那個畫面時，先圈出從左邊哪裡過去。
  const way = typeof last.go === 'string' ? doorsOf(last.go, '') : []
  return { steps: [...clicks('list', way), ...clicks(last.go, last.open ?? []), last], ...(chapter && { chapter: chapter.id }) }
}
