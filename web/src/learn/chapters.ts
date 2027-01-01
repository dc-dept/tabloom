import { CHAPTERS, type Chapter } from '../../../shared/learn/tour.ts'
import { canProject } from '../../../shared/table/project.ts'
import { canArrange, canGate, canGroup, canKeep, type Database, type Field, type Table, type ViewKind } from '../../../shared/types.ts'
import { EXPERT, SAME_ACCESS, hosted } from '../platform/hosted.ts'
import { closable } from '../access/LimitDialog.tsx'

/** 這一步要先到哪裡。沒有寫就是導讀用的那張表。 */
export type Place = 'home' | 'find' | 'todo' | 'ask' | 'relations' | 'platform' | 'list' | { table: string; view?: string }
export interface Step {
  /** 圈出畫面上的哪裡，指第一個看得到的。「選擇器::文字」是裡面寫著那些字的，「||」隔開的依序找。 */
  at: string[]; title: string; text: string
  go?: Place
  /** 到了以後依序按哪些。只打開來看，不能放會存檔、送出或下載的按鈕。「?」開頭的沒有就略過。 */
  open?: string[]
  /** 換他自己找：標題是遇到的情況，按到 `at` 任何一個都算對。 */ quiz?: true
}
export interface Who { database: Database; table: Table; tables: Table[]; canCreate: boolean; admin: boolean; owner: boolean; phone: boolean; /** 手機上一筆一張卡片。 */ cards: boolean }

/** 有欄位從別張表挑的那一張；導讀優先走這種，才看得到關聯。 */
export const mostLinked = (tables: Table[]) => tables.find((t) => linksIn(t).length > 0) ?? tables[0]!
const linksIn = (table: Table) => table.fields.filter((f) => f.linkTable && !f.lookup)

export const DIALOG = ['dialog.dialog[open]'], POPOVER = ['.popover'], MENU = '[aria-label=表格選項]', ITEM = '.popover.menu button::'

/**
 * 人的注意力有限：第一章最多 6 步，其他每章最多 7 步，每步只說一句話，`ux/tour.test.ts` 會檢查。
 * 加新功能時先想能不能併進現有的一步；選單裡看得到、看了就懂的不必另外說。
 */
const chapters: Record<Chapter, (who: Who) => (Step | false)[]> = {
  // 第一次進來只帶這一章：找到資料、改一格、改回來，再加上忘了去哪裡看。
  look: ({ table, tables, phone }) => {
    const names = [table, ...tables.filter((t) => t !== table)].slice(0, 2).map((t) => `「${t.name}」`).join('')
    return [
      { at: phone ? ['.bottombar button:last-child'] : ['.side-list'], title: '所有的表格都在這裡', text: `一張表記一種東西，例如${names}。` },
      phone ? { at: ['.toolbar'], title: '找資料', text: '在這裡搜尋或篩選，不會動到資料。' }
        : { at: ['[data-guide=find]'], title: '找資料', text: '不知道在哪張表，就按這裡打人名或編號。' },
      { at: phone ? ['.cards .card'] : ['.grid tbody tr:has([aria-label^="打開「"])', '.grid tbody tr'], title: phone ? '一張卡片就是一筆' : '一列就是一筆', text: !phone && table.can.update ? '滑鼠移過去按「打開」，看完整的內容。' : '點一下就看完整的內容。' },
      table.can.update && (phone
        ? { open: ROW, at: ['.panel .record-field', '.panel'], title: '改一格', text: table.gate?.holds ? '改好按「儲存」，負責人同意後才會生效。' : '打開以後直接改，再按「儲存」。' }
        : { at: ['.grid tbody td:not(.rownum):not(:has(input[type=checkbox]))'], title: '點格子，直接改', text: table.gate?.holds ? '負責人同意後才會生效。' : '打完按 Enter 就存好。' }),
      (table.can.update || table.can.insert) && { at: ['[data-guide=undo]'], title: '改錯了，按「復原」', text: '一步一步退回去，不用怕改壞。' },
      { at: ['.help-button'], title: '忘了就按「怎麼用」', text: '隨時可以停，下次從停的地方接著看。' },
    ]
  },

  find: ({ table, phone }) => [
    { go: 'find', at: ['.find .table-head'], title: '一次找遍每張表', text: '打人名、編號或電話的一部分，打錯字也找得到。' },
    !EXPERT && { go: 'ask', at: ['.ask-examples', '.ask form'], title: '用一句話問', text: '像問同事一樣打字，也能問總共多少。' },
    { open: ['[data-guide=filter]'], at: POPOVER, title: '只留要看的', text: '挑一個條件，常看的可以存成畫面。' },
    table.fields.some((f) => canGroup(f.kind)) && { open: ['[data-guide=group]'], at: POPOVER, title: '相同的排在一起', text: '分組還能加總，旁邊就是排序和隱藏欄位。' },
    { open: ROW, at: ['.panel-tools button::釘選', '.panel-tools', '.panel'], title: '常看的先釘選', text: `按「☆ 釘選」，這一筆就留在${phone ? '「所有表格」裡' : '左邊'}。` },
  ],

  edit: ({ table, tables, cards }) => {
    const duty = tables.find((t) => t.can.insert && /值日|值班|輪|班表|排班/.test(t.name) && t.fields.some((f) => f.kind === 'date' && !f.readonly))
    return !(table.can.insert || table.can.update) ? [] : [
      table.can.insert && { open: ['[data-guide=add]'], at: ['.panel'], title: '新增一筆', text: '填到一半關掉，回來還能接著填。' },
      table.can.insert && table.can.update && { go: 'list', open: ['.side-menu[data-use=new-table] > button', `${ITEM}貼上資料`], at: ['.paste'], title: '整份放進來', text: '貼上或選 Excel 檔都可以，看過差異再寫入。' },
      table.can.delete && table.can.update && { open: cards ? ['.pick-line button::選取', '.card input[type=checkbox]'] : ['.grid tbody input[type=checkbox]'], at: ['.selected-rows'], title: '勾幾筆，一起改', text: cards ? '很多筆時，長按一筆再往下滑，一路勾過去。' : '很多筆時，按住最左邊往下拖，一路勾過去。' },
      table.can.update && { open: [MENU, `${ITEM}匯入、核對名單`], at: ['.paste'], title: '盤點、點名', text: '貼上或選檔案，先看差異再決定。' },
      !!duty && { go: { table: duty.name }, open: [MENU, `${ITEM}照順序接著往下排`], at: DIALOG, title: '值日、輪班接著排', text: '照原本的順序，一次排好後面幾次。' },
      { open: [...ROW, '.panel-tools button::誰改過'], at: ['.panel .history', '.panel [data-history]', '.panel'], title: '這一筆誰改過', text: '每次修改都有紀錄，按一下就改回。' },
      { open: [MENU, `${ITEM}最近改了什麼`], at: DIALOG, title: '改錯一大片也救得回來', text: '勾起來一次改回，刪掉的 7 天內也能救回。' },
    ]
  },

  build: ({ table, canCreate, phone, cards }) => {
    const text = table.fields.find((f) => f.kind === 'text' && f.name !== table.labelField && !f.readonly) ?? table.fields.find((f) => f.kind === 'text' && !f.readonly)
    return [
      canCreate && { go: 'list', open: ['.side-menu[data-use=new-table] > button'], at: POPOVER, title: '加一張新的表', text: '有 Excel 就匯入，好幾份也能一次搬；沒有就挑範本。' },
      table.can.alter && { open: ['[data-guide=add-field]'], at: DIALOG, title: '多記一項內容', text: '日期、單選、人員或圖片都行，也能自動計算。' },
      table.can.alter && (phone ? { open: [MENU, `${ITEM}修改或刪除欄位`], at: DIALOG, title: '改欄位', text: '改名稱或類型，要刪掉的先看誰在用。' }
        : !!text && !cards && { open: [head(text), `${ITEM}改名稱、類型`], at: DIALOG, title: '改欄位', text: '改名稱或類型，轉不過去的內容會先說。' }),
      canArrange(table) && { ...tool('mark', phone, '上色'), at: DIALOG, title: '重要的自動上色', text: '例如過期的整列變紅。' },
      table.can.alter && table.can.update && !!table.primaryKey && table.fields.some(canProject) && { open: [MENU, `${ITEM}把內容整理成欄位`], at: DIALOG, title: '一大段話，整理成欄位', text: '請你的 AI 分出類型、急不急，你看過才填進表格。' },
      table.can.alter && !table.draft?.of && { open: [MENU, `${ITEM}草稿或正式 || ${ITEM}變成正式`], at: DIALOG, title: '先當草稿，好了再公開', text: '草稿只有你和邀請的人看得到。' },
      table.can.alter && { open: [MENU], at: POPOVER, title: '其他都在「更多」', text: '寫說明、改名都在這裡，用不到了就收進封存區。' },
    ]
  },

  links: ({ table: seen, tables, phone, cards }) => {
    if (tables.length < 2) return []
    // 正在看的表沒有關聯時，換一張有的來說。
    const table = linksIn(seen).length ? seen : mostLinked(tables), go = { table: table.name }
    const link = linksIn(table)[0], target = tables.find((t) => t.name === link?.linkTable), text = tables.flatMap((t) => (t.can.alter && t.primaryKey ? t.fields.filter((f) => f.kind === 'text' && !f.readonly && f.name !== t.labelField).map((f) => ({ t, f })) : []))[0]
    return [
      { go: 'relations', at: ['.relation-map', '.relations'], title: '一張圖看懂怎麼連', text: '點一張表，只看和它有關的。' },
      tables.some((t) => t.can.alter && t.primaryKey) && { go: 'relations', open: ['.relations > header button::連起兩張表', '.relations button::連起兩張表'], at: DIALOG, title: '把兩張表連起來', text: '挑兩張表，就會多一個用挑的欄位。' },
      !!link && !!target && { go, open: ROW, at: [`.panel [data-field=${JSON.stringify(link.name)}]`], title: `「${link.name}」是用挑的`, text: `內容來自「${target.name}」，按名字就打開那一筆。` },
      !!link && !!target && { go: { table: target.name }, open: ROW, at: ['.panel #related-0'], title: '反過來也看得到', text: `連到它的「${table.name}」都列在這裡。` },
      !!link && !!target && table.can.alter && !cards && { go, open: [head(link), `${ITEM}帶出「`], at: DIALOG, title: '帶出那張表的內容', text: '那邊改了，這裡也跟著變。' },
      !!text && !phone && !cards && { go: { table: text.t.name }, open: [head(text.f), `${ITEM}改成從另一張表挑選`], at: DIALOG, title: '打字的，改成用挑的', text: '已經填好的會自動接上。' },
    ]
  },

  views: ({ table, tables }) => {
    const shared = canArrange(table)
    /** 已經有這種畫面就直接打開，沒有就看怎麼加。 */
    const kind = (k: ViewKind, label: string, title: string, text: string): Step | false => {
      const has = viewOf({ table, tables }, k)
      if (has) return { go: has, at: SHOWN[k] ?? ['main'], title, text }
      return shared && { open: [...ADD_VIEW, `.popover.layouts button::${label}`], at: DIALOG, title, text }
    }
    const list = [
      kind('kanban', '看板', '看板：拖卡片改狀態', '也能依負責人分排，看每個人手上有幾件。'),
      kind('timeline', '時間軸', '時間軸：也叫甘特圖', '從開始畫到結束，誰的時間撞到一看就知道。'),
      kind('wide', '寬表', '寬表：像 Excel 那樣填', '月份或日期橫著排，也能排班。'),
      kind('chart', '圖表', '圖表：看多少和變化', '按圖上的一塊，就列出是哪些資料。'),
      kind('overview', '報告', '報告：數字和圖放一頁', '打開就是最新的，也能定時寄出。'),
      kind('form', '表單', '表單：請同事自己填', '挑好問題，把連結傳出去就好。'),
    ]
    return !list.some(Boolean) ? [] : [
      shared && { open: ADD_VIEW, at: ['.popover.layouts'], title: '同一份資料，換個樣子看', text: '現在做得出來的排在前面，下面挑幾種給你看。' },
      ...list,
    ]
  },

  remind: ({ table, tables, owner, phone }) => {
    const shared = canArrange(table), keyed = !!table.primaryKey
    return [
      tables.some((t) => t.can.update) && { go: 'todo', at: ['.todo-body', '.todo'], title: '要處理的都在同一頁', text: '快到期、同事回報、等你同意的，在這裡就能改好。' },
      shared && { ...tool('remind', phone, '提醒'), at: DIALOG, title: '快到期時提醒我', text: '挑日期欄位和提前幾天就好。' },
      keyed && { ...(shared ? { open: [MENU, `${ITEM}別人改了通知我`], at: DIALOG } : { at: ['[data-use=watch]'] }), title: '別人改了就通知我', text: '訂閱整張表，或只訂閱某一筆；自己負責的表本來就會。' },
      keyed && !table.can.update && { open: ROW, at: ['.panel button::這筆有錯'], title: '看到有錯就說一聲', text: '直接填對的內容，維護的人改好會通知你。' },
      canKeep(table) && keyed && { open: [MENU, `${ITEM}自動通知`], at: DIALOG, title: '狀態一改，自動通知', text: '例如改成「完成」時，通知負責的人。' },
      canKeep(table)
        ? { open: [MENU, `${ITEM}負責人與定期確認`], at: DIALOG, title: '誰負責、多久看一遍', text: '數字還不能用時，也從這裡貼告示。' }
        : { at: ['.care-line'], title: '誰負責、多久前更新', text: '有問題就問這個人。' },
      table.can.alter && keyed && { open: [MENU, `${ITEM}避免重複`], at: DIALOG, title: '不讓人登記兩次', text: '編號不能重複，會議室同一時段也不能再借。' },
      owner && table.can.alter && keyed && table.fields.some(canGate) && { open: [MENU, `${ITEM}這張表有多重要`], at: DIALOG, title: '重要的表先經過同意', text: '同意了才會換上新的內容。' },
    ]
  },

  share: ({ database, table, owner }) => [
    owner && { go: 'list', open: INVITE, at: ['dialog.dialog[open] label::對方可以做什麼'], title: '邀請同事', text: '先選只能看或可以改，之後隨時能換。' },
    owner && table.can.alter && closable(table).length > 0 && { open: ['[data-guide=hide] || [data-use=tools]', '?.popover.menu [data-use=hide]', '.popover .not-for || .popover .only-me button'], at: DIALOG, title: '這一欄，不給某些人看', text: '能整欄藏起來，或只遮住一部分。' },
    { open: ROW, at: ['.panel-tools button::複製這一筆的連結', '.panel-tools'], title: '傳一筆給同事', text: '對方打開連結就是這一筆，不能看的當場能申請。' },
    canKeep(table) && { open: [MENU, `${ITEM}看懂這張表`], at: DIALOG, title: '交給別人時，先看這一頁', text: '做什麼、誰在用、還沒處理的，都整理好了。' },
    { go: 'list', open: [...DATABASE, `${ITEM}${owner ? '關於、停用這個資料庫' : '關於這個資料庫'}`], at: DIALOG, title: '由誰負責、要留多久', text: owner ? '寫下用途和代理人，不用了也從這裡停用。' : '有問題要找誰，寫在這裡。' },
    database.access === 'view' && database.state === 'active' && { go: 'list', open: [...DATABASE, `${ITEM}申請修改權限`], at: DIALOG, title: '想要能修改', text: '寫下原因送出，管理者同意後就能改。' },
  ],

  out: ({ owner, phone, canCreate }) => [
    { ...(phone ? {} : { open: ['[data-use=tools]'] }), at: ['.toolbar [data-guide=download]', '.popover.menu [data-use=download]'], title: '下載成 Excel 檔', text: '下載的就是畫面上看到的，旁邊也能列印。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}我的 AI`], at: DIALOG, title: '讓我的 AI 幫忙', text: SAME_ACCESS ? '它看得到的和你一樣；要改資料時先列出來，你按「對」才會寫入。' : '選它能查、能改哪些表格，不會超過你自己的權限。' },
    owner && { go: 'list', open: [...DATABASE, `${ITEM}給其他程式或 AI 使用`], at: DIALOG, title: '給公司的系統或報表工具', text: '建立一把金鑰，隨時可以更換或刪除。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}顯示方式`], at: DIALOG, title: '字太小、畫面太亮', text: '只改你自己看到的畫面。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}給意見`], at: DIALOG, title: '哪裡不好用，告訴我們', text: '剛才的畫面已經截好，圈起來寫一句就好。' },
    canCreate && { go: 'home', at: ['.home .practice-entry'], title: '想自己試，就動手練習', text: '用假資料一關一關做，做對了自動打勾。' },
  ],

  admin: ({ admin }) => !admin ? [] : [
    { go: 'platform', at: ['.platform .vitals', '.platform'], title: '平台總覽', text: '先處理寫紅字的，看不到表格的內容。' },
    { go: 'platform', at: ['.platform [aria-label=有沒有發揮作用]'], title: '有沒有發揮作用', text: '有人管、有人用、問題有解決，看這三張圖。' },
    { go: 'platform', at: ['.platform [aria-label=備份與還原]'], title: '備份有沒有真的還原過', text: '做完還原演練，就記在這裡。' },
    { go: 'list', open: ACCOUNT, at: POPOVER, title: '系統管理都在這裡', text: '使用者、群組、使用狀況和公司風格，按你的名字就看到。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}部門調整`], at: DIALOG, title: '部門合併或拆分', text: '先看誰會多看到、少看到什麼，再套用。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}大家的意見`], at: DIALOG, title: '大家的意見', text: '決定會不會改並回覆，提的人看得到。' },
    !!hosted?.backup && { go: 'list', open: [...ACCOUNT, `${ITEM}備份`], at: DIALOG, title: '備份與還原', text: '下載整份備份，需要時從這裡還原。' },
  ],
}

/** 已經有的這種畫面，正在看的表優先。 */
export const viewOf = ({ table, tables }: Pick<Who, 'table' | 'tables'>, k: ViewKind) => [table, ...tables].flatMap((t) => t.views.filter((v) => v.kind === k).map((v) => ({ table: t.name, view: v.id })))[0]

/** 打開第一筆；只能看的人沒有「打開」，點那一列就好。 */
export const ROW = ['.cards .card || .grid tbody button[aria-label^="打開「"] || .grid tbody td:not(.rownum)']
/** 手機上已經有別的畫面時，要先打開清單才按得到「＋」。 */
export const ADD_VIEW = ['[data-guide=views]::＋ || [data-guide=views]', '?.popover.menu button::＋ 圖表']
export const INVITE = ['.side-foot button::邀請同事'], DATABASE = ['[aria-label=資料庫選項]'], ACCOUNT = ['.side-menu[data-use=account] > button']
const SHOWN: Partial<Record<ViewKind, string[]>> = { wide: ['.wide-page'], kanban: ['.kanban'], timeline: ['.timeline'], chart: ['.chart-page', '.chart'], overview: ['.overview'], form: ['.form-page'] }
/** 欄位名稱上的選單。 */
export const head = (f: Field | undefined) => `th[data-field=${JSON.stringify(f?.name ?? '')}] > button[aria-haspopup=menu]`
/** 手機上直接是按鈕，電腦上收在同一顆裡。 */
const tool = (use: string, phone: boolean, text: string) => ({ open: phone ? [`.toolbar [data-guide=${use}]`] : ['[data-use=tools]', `${ITEM}${text}`] })

/** 手機上打開清單的按鈕。 */
export const LIST = '.bottombar button:last-child'
/** 從左邊的哪裡進去；要按兩下的依序寫。 */
const DOORS: Record<Extract<Place, string>, string[]> = {
  home: ['.sidebar .find-button::首頁'], find: ['.sidebar [data-guide=find]'], ask: ['.sidebar .find-button::問問看'], todo: ['.sidebar [data-guide=todo]'],
  relations: [...DATABASE, `${ITEM}表格之間的關係`], platform: [...ACCOUNT, `${ITEM}平台總覽`], list: [],
}
const MAP = '.side-head button::看關係圖'
export const doorsOf = (go: Place | undefined, table: string): string[] => (typeof go === 'string' ? (go === 'relations' && document.querySelector('.side-head button') ? [MAP] : DOORS[go]) : [`.side-table > button[data-side=${JSON.stringify(go?.table ?? table)}]`])

/** 每章最後換他自己找一次：說一個會遇到的情況，不說按鈕的名字。自己按過才記得在哪裡；按了只告訴他對不對，不會真的打開。 */
const QUIZ: Record<Chapter, (who: Who) => Omit<Step, 'text' | 'quiz'> | false> = {
  look: ({ table }) => (table.can.update || table.can.insert ? { at: ['[data-guide=undo]'], title: '剛剛改錯一格，想退回去' } : { at: ['.help-button'], title: '忘記怎麼做了' }),
  find: () => ({ go: 'list', at: ['.sidebar [data-guide=find]'], title: '要找一個人，不知道在哪張表' }),
  edit: ({ table }) => table.can.insert && table.can.update && { go: 'list', at: ['.side-menu[data-use=new-table] > button'], title: '手上有一份 Excel 清單要放進來' },
  build: ({ table, phone }) => table.can.alter && !phone && { at: ['[data-guide=add-field]'], title: '每一筆還想多記一個電話' },
  links: () => ({ go: 'list', at: [MAP, ...DATABASE], title: '想看所有的表怎麼連在一起' }),
  views: (who) => canArrange(who.table) && { at: ['[data-guide=views]::＋ || [data-guide=views]'], title: '想把這張表變成看板' },
  remind: ({ tables }) => tables.some((t) => t.can.update) && { go: 'list', at: ['.sidebar [data-guide=todo]'], title: '今天有哪些事要處理' },
  share: ({ owner }) => owner && { go: 'list', at: INVITE, title: '想讓同事也看得到' },
  out: () => ({ go: 'list', at: ACCOUNT, title: '想讓自己的 AI 來查資料' }),
  admin: () => ({ go: 'list', at: ACCOUNT, title: '想看整個平台有沒有問題' }),
}

/** 這個人走得到的章節；一步都沒有的不列。 */
export const chaptersFor = (who: Who) => (Object.keys(CHAPTERS) as Chapter[]).map((id) => {
  const steps = chapters[id](who).filter((s) => !!s), quiz = steps.length > 0 && QUIZ[id](who)
  return { id, name: CHAPTERS[id], steps: quiz ? [...steps, { text: '', ...quiz, quiz: true as const }] : steps }
}).filter((c) => c.steps.length > 0)

/** 第一次用到這些時，提示有哪一章可以看。每個人一看就懂的（新增、搜尋、復原）不提示。 */
export const HINTS: Record<string, Chapter> = {
  'click.group': 'find', 'screen.ask': 'find', 'open.import': 'edit', 'open.table': 'build', 'open.template': 'build', 'open.field': 'build', 'screen.relations': 'links',
  'open.view': 'views', 'screen.kanban': 'views', 'screen.calendar': 'views', 'screen.timeline': 'views', 'screen.gallery': 'views', 'screen.wide': 'views', 'screen.chart': 'views', 'screen.overview': 'views', 'screen.across': 'views',
  'open.remind': 'remind', 'open.watch': 'remind', 'open.automate': 'remind', 'open.gate': 'remind', 'open.rule': 'remind', 'open.invite': 'share', 'click.download': 'out', 'click.print': 'out', 'screen.platform': 'admin',
}
