import { CHAPTERS, type Chapter } from '../../shared/tour.ts'
import { canProject } from '../../shared/project.ts'
import { canArrange, canGate, canGroup, canKeep, type Database, type Field, type Table, type ViewKind } from '../../shared/types.ts'
import { hosted } from './hosted.ts'
import { laneFields } from './LaneBoard.tsx'
import { closable } from './LimitDialog.tsx'
import { WHO } from './names.ts'

/** 這一步要先到哪裡。沒有寫就是導讀用的那張表。 */
export type Place = 'home' | 'find' | 'todo' | 'ask' | 'relations' | 'platform' | 'list' | { table: string; view?: string }
export interface Step {
  /** 圈出畫面上的哪裡，指第一個看得到的。「選擇器::文字」是裡面寫著那些字的，「||」隔開的依序找。 */
  at: string[]; title: string; text: string
  go?: Place
  /** 到了以後依序按哪些。只打開來看，不能放會存檔、送出或下載的按鈕。「?」開頭的沒有就略過。 */
  open?: string[]
}
export interface Who { database: Database; table: Table; tables: Table[]; canCreate: boolean; admin: boolean; owner: boolean; phone: boolean; /** 手機上一筆一張卡片。 */ cards: boolean }

/** 有欄位從別張表挑的那一張；導讀優先走這種，才看得到關聯。 */
export const mostLinked = (tables: Table[]) => tables.find((t) => linksIn(t).length > 0) ?? tables[0]!
const linksIn = (table: Table) => table.fields.filter((f) => f.linkTable && !f.lookup)

const DIALOG = ['dialog.dialog[open]'], POPOVER = ['.popover'], MENU = '[aria-label=表格選項]', ITEM = '.popover.menu button::'
/** 視窗裡選欄位類型的那一格。 */
const KIND = ['dialog.dialog[open] label:has(> select)::類型']

const chapters: Record<Chapter, (who: Who) => (Step | false)[]> = {
  look: ({ table, tables, canCreate, phone }) => {
    const names = [table, ...tables.filter((t) => t !== table)].slice(0, 2).map((t) => `「${t.name}」`).join('')
    const to = linksIn(table)[0], from = tables.find((t) => t !== table && linksIn(t).some((f) => f.linkTable === table.name))
    const type = table.gate?.holds ? '點格子直接打字。寫著「等同意」的，負責人同意後才會生效。' : '點格子直接打字，按 Enter 就存好，改錯了可以復原。'
    return [
      phone
        ? { at: ['.bottombar button:last-child'], title: '所有的表格都在這裡', text: `一張表記一種東西，例如${names}。${canCreate ? '要新增表格，或一次找遍每張表，也按這裡。' : '一次找遍每張表，也按這裡。'}` }
        : { at: ['.side-list'], title: '這裡是所有的表格', text: `一張表記一種東西，例如${names}。按名稱就打開。` },
      !phone && { at: ['[data-guide=find]'], title: '不知道在哪張表，就按這裡', text: '打人名、編號或電話的一部分，一次找遍每張表。' },
      { at: phone ? ['.cards .card'] : ['.grid tbody tr:has([aria-label^="打開「"])', '.grid tbody tr'], title: phone ? '一張卡片就是一筆' : '一列就是一筆',
        text: phone ? `點一下就打開，看完整的內容${table.can.update ? '，也在裡面修改' : ''}。` : table.can.update ? `${type}滑鼠移過去，最左邊會出現「打開」。` : '點一下就打開，看完整的內容。' },
      (!!to || !!from) && { at: ['.linked-row', '[aria-label="表格選項"]'], title: '這張表和哪些表有關', text: `${to ? `這裡的「${to.name}」是從「${to.linkTable}」挑的，那邊改了，這裡也跟著變。` : `「${from!.name}」的每一筆，會從這張表挑一筆。`}${phone && canArrange(table) ? '按「更多」裡的「看關係圖」，看它們怎麼連。' : '按名稱就跳過去看。'}` },
      { at: phone ? ['.toolbar'] : ['.search'], title: '只看需要的那幾筆', text: `${phone ? '在這裡搜尋和篩選。' : '打幾個字就能搜尋，也可以按「篩選」挑條件。'}只有你的畫面會變，不會動到資料。` },
      canArrange(table)
        ? { at: ['.table-head .tabs', '.tabs'], title: '同一份資料，換個樣子看', text: '按「＋」能加上日曆、看板或圖表，資料還是同一份。' }
        : table.views.length > 0 && { at: ['.table-head .tabs', '.tabs'], title: '同一份資料，換個樣子看', text: '同事存好的畫面排在這裡，按一下就換。' },
      !phone && canCreate && { at: ['.side-menu[data-use=new-table]'], title: '放進自己的清單', text: '貼上 Excel 的內容、匯入檔案，或挑一個範本，都從這裡開始。' },
      { at: ['.help-button'], title: '忘了就按「怎麼用」', text: '每件事都有步驟，也能把按鈕圈給你看。這個導讀和其他章節在最上面，隨時可以重看。' },
    ]
  },

  find: ({ table, tables, phone, cards }) => {
    const group = table.fields.find((f) => f.kind === 'select') ?? table.fields.find((f) => canGroup(f.kind)), many = tables.length > 1
    return [
      many && { go: 'home', at: ['.home .find-body > section', '.home'], title: '首頁先列要你做的事', text: '快到期、等你同意的排在最前面，下面是常用的表和常問的問題。' },
      { go: 'find', at: ['.find .table-head'], title: '一次找遍每張表', text: '打人名、編號或電話的一部分。同音字、打錯字也找得到，還能一次換掉某個人負責的資料。' },
      { go: 'ask', at: ['.ask-examples', '.ask form'], title: '用一句話問', text: '像問同事一樣打字，也能問總共多少、哪個最多。用了哪些條件都會列出來，不對就拿掉。' },
      { at: ['.search'], title: '在這張表裡搜尋', text: '用空格隔開幾個詞，就能找得更準。結果太多時，下面會列出按哪個條件最快變少。' },
      { open: ['[data-guide=filter]'], at: POPOVER, title: '篩選：只留符合條件的', text: `挑一個欄位和條件${group ? `，例如只看某一種「${group.name}」` : ''}。常常要看的，按「把這個畫面存起來」。` },
      { open: ['[data-guide=sort]'], at: POPOVER, title: '排序：換個先後', text: '例如日期從早到晚、金額由大到小，也能再加第二個。' },
      !!group && { open: ['[data-guide=group]'], at: POPOVER, title: '分組：看每一類有幾筆', text: '相同內容的排在一起，還能加總數字，或只看每組的筆數與合計。' },
      { open: ['[data-guide=hide]'], at: POPOVER, title: '隱藏用不到的欄位', text: '取消勾選就看不到，資料都還在，隨時能勾回來。' },
      !cards && { open: [head(table.fields.find((f) => f.name === table.labelField) ?? table.fields[1])], at: ['.popover.at-pointer'], title: '按欄位名稱也有選單', text: '排序、篩選、分組和這一欄的設定，都在同一個地方。' },
      !cards && { at: ['.grid thead'], title: '欄位可以自己排', text: '拖曳名稱換順序，拖右邊的線改寬度，點兩下就調成剛好。' },
      { open: ROW, at: ['.panel-tools', '.panel'], title: '打開一筆，看完整內容', text: `「☆ 釘選」會把它留在${phone ? '「所有表格」裡' : '左邊'}，「複製這一筆的連結」可以傳給同事。` },
      { go: 'list', open: [`[aria-label="「${table.name}」的選項"]`], at: POPOVER, title: '表格太多時整理清單', text: `按表格旁邊的「⋯」，可以釘選到最上面${canArrange(table) ? '，或收進同一組' : ''}。` },
    ]
  },

  edit: ({ table, tables, canCreate, phone, cards }) => {
    const duty = tables.find((t) => t.can.insert && /值日|值班|輪|班表|排班/.test(t.name) && t.fields.some((f) => f.kind === 'date' && !f.readonly))
    return !(table.can.insert || table.can.update) ? [] : [
    table.can.insert && { open: ['[data-guide=add]'], at: ['.panel'], title: '新增一筆', text: '一格一格填好再按「新增」。填到一半關掉，回來還能接著填。' },
    table.can.update && !cards && { at: ['.grid tbody'], title: '直接在格子裡改', text: '像 Excel 一樣點了就打字，也能整塊複製貼上，或按 Ctrl+D 往下填滿。' },
    table.can.insert && table.can.update && { go: 'list', open: ['.side-menu[data-use=new-table] > button', `${ITEM}貼上資料`], at: ['.paste'], title: '貼上整份清單', text: '從 Excel、網頁或訊息複製過來就好。會先標出哪些是新的、哪些要改，按寫入之前都不會動到資料。' },
    table.can.insert && { open: [MENU, `${ITEM}匯入 Excel`], at: DIALOG, title: '匯入整個檔案', text: 'Excel 或 CSV 都可以。用新版的檔案更新時，會先列出哪幾筆不一樣。' },
    table.can.delete && table.can.update && { open: cards ? ['.toolbar button::其他工具', '.toolbar button::選取', '.card input[type=checkbox]'] : ['.grid tbody input[type=checkbox]'], at: ['.selected-rows'], title: '勾選幾筆，一起處理', text: '可以一起修改、複製成新的或刪除。勾兩筆以上，還能合併成一筆。' },
    table.can.update && { open: [MENU, `${ITEM}尋找與取代`], at: DIALOG, title: '尋找與取代', text: '例如把離職同事換成接手的人。會先說有幾筆，換完也能復原。' },
    table.can.update && { open: [MENU, `${ITEM}拿一份名單`], at: ['.paste'], title: '盤點、點名：核對名單', text: '貼上掃到的編號或簽到的名字，一次標好誰在名單上、誰不在。' },
    !!duty && { go: { table: duty.name }, open: [MENU, `${ITEM}照順序接著往下排`], at: DIALOG, title: '值日、輪班接著排', text: '看得出多久一次、誰接著誰，填再排幾次就好。' },
    { at: ['[data-guide=undo]'], title: '改錯了，按「復原」', text: `可以一步一步退回${phone ? '' : '，也能按 Ctrl+Z'}。` },
    { open: [...ROW, '.panel-tools button::誰改過'], at: ['.panel .history', '.panel [data-history]', '.panel'], title: '這一筆誰改過', text: '每次修改都寫著誰、什麼時候、從什麼改成什麼，按一下就改回。' },
    { open: [MENU, `${ITEM}最近改了什麼`], at: DIALOG, title: '整張表最近改了什麼', text: '一年內的新增與修改都在這裡。改錯好幾筆時，勾起來一次改回去。' },
    { open: [MENU, `${ITEM}回看某一天`], at: DIALOG, title: '回看某一天的樣子', text: '選一個日期，那天和現在的內容會並排。只能看，不會改到資料。' },
    { open: [MENU, `${ITEM}最近刪除的資料`], at: DIALOG, title: '刪掉的救得回來', text: `7 天內都能救回。${canCreate ? `整張表刪掉也一樣，${phone ? '「所有表格」裡' : '左邊'}會出現「最近刪除的表格」。` : ''}` },
    ]
  },

  build: ({ table, canCreate, phone, cards }) => {
    const text = table.fields.find((f) => f.kind === 'text' && f.name !== table.labelField && !f.readonly) ?? table.fields.find((f) => f.kind === 'text' && !f.readonly)
    const dressed = table.fields.find((f) => f.kind === 'number' && !f.primaryKey) ?? table.fields.find((f) => f.kind === 'select' || f.kind === 'date')
    const picked = table.fields.find((f) => f.kind === 'select')
    return [
      canCreate && { go: 'list', open: ['.side-menu[data-use=new-table] > button'], at: POPOVER, title: '加一張新的表', text: '有清單就貼上或匯入，沒有就從範本或空白開始。' },
      canCreate && { go: 'list', open: ['.side-menu[data-use=new-table] > button', `${ITEM}從範本開始`], at: DIALOG, title: '從範本開始', text: '裡面有編好的範例，四十多種功能都能動手試。看完再一次換成自己的。' },
      canCreate && { go: 'list', open: ['.side-menu[data-use=new-table] > button', `${ITEM}匯入 Excel`], at: DIALOG, title: '好幾份 Excel 一次搬', text: '一次選好幾個檔案，會照公式畫出哪一張餵給哪一張，看過再搬。搬錯了能整批改回。' },
      canCreate && { go: 'list', open: ['.side-menu[data-use=new-table] > button', `${ITEM}從空白開始`], at: DIALOG, title: '從空白開始', text: '寫下每一筆要記什麼就好。是日期、數字還是勾選，會依名稱先猜好。' },
      ...(!table.can.alter ? [] : [
        { open: ['[data-guide=add-field]'], at: DIALOG, title: '多記一項內容', text: '按「＋ 新增欄位」。取名叫「客戶」這種已經有的表，會問要不要直接從那裡挑。' },
        { open: ['[data-guide=add-field]'], at: KIND, title: '挑一種欄位類型', text: '單選、日期、人員、圖片、附件，或從另一張表挑。選對類型，才能提醒、畫圖和加總。' },
        { open: ['[data-guide=add-field]'], at: KIND, title: '讓它自己算', text: '同一個選單裡還有「自動計算」和「統計」，例如數量乘單價、相差幾天，內容改了就重算。' },
      ] satisfies Step[]),
      table.can.alter && !!text && !cards && { open: [head(text), `${ITEM}改名稱、類型`], at: DIALOG, title: '改欄位的名稱或類型', text: '換類型之前，會先說哪些內容轉不過去。' },
      table.can.alter && phone && { open: [MENU, `${ITEM}修改或刪除欄位`], at: DIALOG, title: '改欄位的名稱或類型', text: '挑一欄來改，換類型之前會先說哪些內容轉不過去。要拿掉的，先看誰在用。' },
      table.can.alter && table.can.update && !!text && !cards && { open: [head(text)], at: [`${ITEM}拆成好幾欄`], title: '一格寫了兩件事，拆開', text: '例如「王小明（A101）」拆成姓名和工號，拆不開的會先列出來。' },
      table.can.alter && table.can.update && !!table.primaryKey && table.fields.some(canProject) && { open: [MENU, `${ITEM}把內容整理成欄位`], at: DIALOG, title: '一大段話，整理成欄位', text: '定好要分出「問題類型」「急迫程度」這幾欄，請你的 AI 逐筆看過。你看過才會填進表格。' },
      canArrange(table) && !!dressed && !cards && { open: [head(dressed), dressed.kind === 'number' ? `${ITEM}顯示成` : dressed.kind === 'select' ? `${ITEM}標籤的顏色` : `${ITEM}日期的寫法`], at: DIALOG, title: '換一種顯示方式', text: '數字顯示成金額或進度條，日期加上星期，標籤換顏色。資料本身不變。' },
      canArrange(table) && { ...tool('mark', phone, '上色'), at: DIALOG, title: '重要的自動上色', text: `例如過期的整列變紅${picked ? `，或依「${picked.name}」分顏色` : ''}。內容改了，顏色也跟著變。` },
      table.can.alter && { open: [MENU, `${ITEM}寫說明`], at: DIALOG, title: '替欄位寫說明', text: '寫下單位、縮寫和什麼時候要填，同事和 AI 助理都會看到。' },
      table.can.alter && !table.draft?.of && { open: [MENU, `${ITEM}草稿或正式 || ${ITEM}變成正式`], at: DIALOG, title: '先當草稿，好了再公開', text: '草稿只有你和邀請的人看得到。準備好就變成正式，資料不用搬。要大改時也能改回草稿。' },
      table.can.alter && { open: [MENU], at: [`${ITEM}收進封存區`], title: '用不到了，先收起來', text: '收進封存區以後只能看，隨時可以拿回來，不用急著刪掉。' },
    ]
  },

  links: ({ table: seen, tables, canCreate, phone, cards }) => {
    if (tables.length < 2) return []
    // 正在看的表沒有關聯時，換一張有的來說。
    const table = linksIn(seen).length ? seen : mostLinked(tables), go = { table: table.name }
    const link = linksIn(table)[0], target = tables.find((t) => t.name === link?.linkTable), text = tables.flatMap((t) => (t.can.alter && t.primaryKey ? t.fields.filter((f) => f.kind === 'text' && !f.readonly && f.name !== t.labelField).map((f) => ({ t, f })) : []))[0]
    return [
      { go: 'relations', at: ['.relation-map', '.relations'], title: '一張圖看懂怎麼連', text: `${phone ? '' : '線的兩端是一筆對幾筆，'}點一張表，只看和它有關的。` },
      tables.some((t) => t.can.alter && t.primaryKey) && { go: 'relations', open: ['.relations > header button::連起兩張表', '.relations button::連起兩張表'], at: DIALOG, title: '把兩張表連起來', text: '挑兩張表，再說一筆要對一筆還是好幾筆，就會多一個用挑的欄位。' },
      !!link && !!target && { go, open: ROW, at: [`.panel [data-field=${JSON.stringify(link.name)}]`], title: `「${link.name}」是用挑的`, text: `內容來自「${target.name}」。按名字就打開那一筆${table.can.update ? '，名單裡沒有的也能當場新增' : ''}。` },
      !!link && !!target && { go: { table: target.name }, open: ROW, at: ['.panel #related-0'], title: '反過來也看得到', text: `打開一筆「${target.name}」，連到它的「${table.name}」都列在這裡，不必到處找。` },
      !!link && !!target && table.can.alter && !cards && { go, open: [head(link), `${ITEM}帶出「`], at: DIALOG, title: '帶出那張表的內容', text: `直接在這裡看到「${target.name}」的其他欄位，那邊改了，這裡也跟著變。` },
      !!link && !!target?.can.alter && { go: { table: target.name }, open: ['[data-guide=add-field]'], at: KIND, title: '統計連過來的資料', text: `在這裡選「統計」，每一筆就會寫著有幾筆「${table.name}」、合計多少。` },
      !!text && !cards && { go: { table: text.t.name }, open: [head(text.f), `${ITEM}改成從另一張表挑選`], at: DIALOG, title: '原本打字的，改成用挑的', text: '已經填好的會依名稱自動接上，後悔了也能改回打字。' },
      canCreate && table.can.alter && { go, open: [MENU, `${ITEM}拆成另一張表`], at: DIALOG, title: '一直重複的，只記一次', text: '同樣的內容每一筆都抄時，搬到新的表，以後只要改一個地方。' },
    ]
  },

  views: ({ table, tables, canCreate }) => {
    const shared = canArrange(table)
    /** 已經有這種畫面就直接打開，沒有就看怎麼加。 */
    const kind = (k: ViewKind, label: string, title: string, text: string): Step | false => {
      const has = [table, ...tables].flatMap((t) => t.views.filter((v) => v.kind === k).map((v) => ({ table: t.name, view: v.id })))[0]
      if (has) return { go: has, at: SHOWN[k] ?? ['main'], title, text }
      return shared && { open: [...ADD_VIEW, `.popover.layouts button::${label}`], at: DIALOG, title, text }
    }
    /** 分得出狀態又看得出是誰的事，才排得成一人一排。 */
    const busy = [table, ...tables].find((t) => {
      const state = t.fields.find((f) => f.kind === 'select' && !f.readonly)
      return canArrange(t) && !!state && laneFields(t, state.name).some((f) => f.kind === 'person' || WHO.test(f.name))
    })
    const list = [
      kind('kanban', '看板', '看板：分成幾欄', '照狀態排成一欄一欄，拖曳卡片就改狀態。'),
      !!busy && { go: { table: busy.name }, open: [...ADD_VIEW, '.popover.layouts button::每個人手上的事'], at: DIALOG, title: '每個人手上有幾件', text: '看板再依負責人分成一人一排，拖一次就換人、改狀態。' },
      kind('calendar', '日曆', '日曆：哪天有什麼事', '好幾天的事會畫成長條，拖到別天就改日期。'),
      kind('timeline', '時間軸', '時間軸：從開始畫到結束', '也叫甘特圖。看得出誰的時間撞到，還能標出哪件要等哪件做完。'),
      kind('gallery', '圖庫', '圖庫：看照片找東西', '一筆一張卡片，適合設備、產品和樣品。'),
      kind('chart', '圖表', '圖表：看多少和變化', '長條、折線、圓餅或對照表。按一下圖上的某一塊，就列出是哪些資料。'),
      kind('overview', '報告', '報告：數字、圖和清單放一頁', '設定一次，之後打開都是最新的。可以印成 PDF，也能定時送到 Teams 或 email。'),
      kind('wide', '寬表', '寬表：像 Excel 那樣填', '月份或日期橫著排，直接在格子裡打字；也能排成一塊一塊的排班格，拖一下就換班。'),
      kind('across', '跨表畫面', '跨表畫面：好幾張表合著看', '沿著關聯挑欄位，好幾層也可以，不會另外存一份。'),
      kind('form', '表單', '表單：請同事自己填', '挑好要問哪些問題，把連結傳出去。也能依前面的答案決定要不要問。'),
    ]
    return !list.some(Boolean) ? [] : [
      shared && { open: ADD_VIEW, at: ['.popover.layouts'], title: '同一份資料，換個樣子看', text: '欄位夠用的排在前面，還差哪一欄也會標出來。改了哪個畫面，資料都是同一份。' },
      ...list,
      shared && canCreate && { open: [...ADD_VIEW, '.popover.layouts button::在圖上畫計畫'], at: DIALOG, title: '還沒有數字，也能先畫', text: '直接在圖上拖出每個月的計畫，表格會自動建好。' },
    ]
  },

  remind: ({ table, tables, owner, phone }) => {
    const shared = canArrange(table), keyed = !!table.primaryKey
    return [
      tables.some((t) => t.can.update) && { go: 'todo', at: ['.todo-body', '.todo'], title: '要處理的都在同一頁', text: '快到期、同事回報、等同意，還有可能打錯的，在原地就能改好。' },
      shared && { ...tool('remind', phone, '提醒'), at: DIALOG, title: '快到期時提醒我', text: '挑日期欄位和提前幾天。之後打開就看到有幾筆，也能只提醒自己負責的。' },
      keyed && { ...(shared ? { open: [MENU, `${ITEM}訂閱這張表`], at: DIALOG } : { at: ['[data-use=watch]'] }), title: '別人改了就通知我', text: '訂閱整張表，或打開一筆只訂閱那一筆。只有自己看得到，之後在帳號的「我的訂閱」調整。' },
      keyed && { open: ROW, at: ['.panel .comments'], title: '在這一筆底下討論', text: '輸入 @ 就能提到同事，他打開 tabloom 會看到提醒。' },
      keyed && !table.can.update && { open: ROW, at: ['.panel button::這筆有錯'], title: '看到有錯就說一聲', text: '挑哪一欄不對，也能直接填對的內容。維護的人改好以後，會提醒你。' },
      canKeep(table) && keyed && { open: [MENU, `${ITEM}自動通知`], at: DIALOG, title: '狀態一改，自動通知', text: '例如改成「完成」時通知負責的人，或在另一張表加好下一筆。' },
      canKeep(table) && keyed && { open: [MENU, `${ITEM}請每個人確認`], at: DIALOG, title: '請每個人確認自己的資料', text: '每位同事先看到自己那幾筆，按「都對」或寫下要改的，你看得到誰還沒回。' },
      canKeep(table) && { open: [MENU, `${ITEM}在表上貼告示`], at: DIALOG, title: '在表上貼告示', text: '像「盤點中，先別引用」這種話，貼在表格最上面，報告和 AI 也看得到。到了那天自動拿掉。' },
      canKeep(table)
        ? { open: [MENU, `${ITEM}負責人與定期確認`], at: DIALOG, title: '誰負責、多久看一遍', text: '這裡可以換人負責。到期時會請他確認，來查的人也看得到哪一天確認過。' }
        : { at: ['.care-line'], title: '誰負責、多久前更新', text: '有問題就問這個人，也看得到內容新不新。' },
      table.can.alter && keyed && { open: [MENU, `${ITEM}避免重複`], at: DIALOG, title: '不讓人登記兩次', text: '同一個編號不能重複，同一間會議室同一時段也不能再借。' },
      owner && table.can.alter && keyed && table.fields.some(canGate) && { open: [MENU, `${ITEM}修改要先經過同意`], at: DIALOG, title: '重要的修改先經過同意', text: '挑哪些欄位、哪些人要先同意。送出後維持原本的內容，同意了才會換上。' },
    ]
  },

  share: ({ database, table, owner }) => [
    owner && { go: 'list', at: ['.side-foot button::邀請同事'], title: '邀請同事從這裡開始', text: '一位、好幾位或整個群組都可以，對方不必另外有資料庫帳號。' },
    owner && { go: 'list', open: INVITE, at: ['dialog.dialog[open] label::對方可以做什麼'], title: '先選對方能做什麼', text: '只能看，或可以改（也能建立新表）。之後隨時能換，也可以只給用到某一天。' },
    owner && { go: 'list', open: INVITE, at: DIALOG, title: '每個人看到的可以不同', text: '能藏起整張表，邀請後再按名字旁的「看得到全部（更改）」，限定哪幾筆、遮住哪幾欄。' },
    owner && table.can.alter && closable(table).length > 0 && { open: ['[data-guide=hide]', '.popover .not-for || .popover .only-me button'], at: DIALOG, title: '這一欄，不給某些人看', text: '一位一位選看得到、遮住一部分或看不到，下面直接畫出對方打開的樣子。' },
    { open: ROW, at: ['.panel-tools button::複製這一筆的連結', '.panel-tools'], title: '傳一筆給同事', text: '對方打開連結就是這一筆。還不能看的人，當場就能申請。' },
    canKeep(table) && { open: [MENU, `${ITEM}看懂這張表`], at: DIALOG, title: '接手的人，先看這一頁', text: '做什麼、誰在用、固定要做的事和還沒處理的，都從紀錄整理好，不用另外寫。' },
    canKeep(table) && { open: [MENU, `${ITEM}大家在用你的資料`], at: DIALOG, title: '有多少人在用', text: '看得到最近大概有多少同事看過、來自哪些部門，不會列出是誰。' },
    { go: 'list', open: DATABASE, at: POPOVER, title: '這個資料庫的設定', text: owner ? '重新命名、給其他程式使用，或加入另一個資料庫，都在這裡。' : '看由誰負責，或加入另一個資料庫，都在這裡。' },
    { go: 'list', open: [...DATABASE, `${ITEM}關於這個資料庫`], at: DIALOG, title: '由誰負責、要留多久', text: owner ? '寫下用途和代理人。不再需要時，也從這裡停用與封存，不會馬上刪掉。' : '有問題要找誰、這份資料會保留多久，都寫在這裡。' },
    database.access === 'view' && database.state === 'active' && { go: 'list', open: [...DATABASE, `${ITEM}申請修改權限`], at: DIALOG, title: '想要能修改', text: '你現在只能看。寫下原因送出，管理者同意後就能改。' },
  ],

  out: ({ table, owner, phone, canCreate }) => [
    { ...(phone ? {} : { open: ['[data-use=tools]'] }), at: ['.toolbar [data-guide=download]', '.popover.menu [data-use=download]'], title: '下載成 Excel 檔', text: '下載的就是畫面上看到的內容，篩選過就只有那幾筆。' },
    { ...tool('print', phone, '列印'), at: DIALOG, title: '印在紙上', text: '只印內容，不會印出按鈕。可以每組換一頁，也能加一欄簽名。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}我的 AI`], at: DIALOG, title: '讓我的 AI 幫忙', text: `選它能查、能改哪些表格、用多久。它能做的不會超過你${table.can.update ? '，改了什麼也都有紀錄' : ''}。` },
    owner && { go: 'list', open: [...DATABASE, `${ITEM}給其他程式或 AI 使用`], at: DIALOG, title: '給公司的系統或報表工具', text: '建立一把大家共用的金鑰，選好看得到哪些表格，隨時可以更換或刪除。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}顯示方式`], at: DIALOG, title: '字太小、畫面太亮', text: '換字的大小、深色、每一列多高和主題色。只改你自己看到的畫面。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}我的小苗`], at: DIALOG, title: '整理資料，小苗會長大', text: '整理資料、看完導讀都會得到陽光，可以換造型。只有自己看得到，不想玩就收起來。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}給意見`], at: DIALOG, title: '哪裡不好用，告訴我們', text: '寫一句話，也能截圖圈出問題。有回覆時，首頁看得到。' },
    canCreate && { go: 'home', at: ['.home .practice-entry'], title: '想自己試，就動手練習', text: '用假資料一關一關做，做對了自動打勾。只有你看得到，練完一次清掉。' },
  ],

  admin: ({ admin }) => !admin ? [] : [
    { go: 'platform', at: ['.platform .vitals', '.platform'], title: '平台總覽', text: '有幾個資料庫、哪些要先處理、最近有多少人用，一頁看完。看不到表格的內容。' },
    { go: 'platform', at: ['.platform [aria-label=有沒有發揮作用]'], title: '有沒有發揮作用', text: '有人管、有人用、問題有解決，三張圖看整體，不會列出是誰。' },
    { go: 'platform', at: ['.platform [aria-label=每個資料庫]'], title: '每個資料庫由誰負責', text: '沒有人管、太久沒用或權限太大的，會寫出該做什麼。' },
    { go: 'platform', at: ['.platform [aria-label=備份與還原]'], title: '備份有沒有真的還原過', text: '做完還原演練就記在這裡，太久沒做會提醒。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}使用者`], at: DIALOG, title: '使用者', text: '加入同事、設定誰是系統管理員，離職的人在這裡停用。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}群組`], at: DIALOG, title: '群組', text: '把同部門的人放在一起，一次分享給整組。加入或離開的人，權限自動跟著變。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}部門調整`], at: DIALOG, title: '部門合併或拆分', text: '貼上名單或選要合併的部門，先看誰會多看到、少看到什麼，再決定套用。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}大家的意見`], at: DIALOG, title: '大家的意見', text: '決定會不會改並回覆，提的人在首頁看得到。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}使用狀況`], at: DIALOG, title: '使用狀況', text: '哪些功能有人用、打開後有沒有做完。只統計次數，不記是誰。' },
    { go: 'list', open: [...ACCOUNT, `${ITEM}公司風格`], at: DIALOG, title: '公司風格', text: '設定名稱、主色和標誌，每個人的畫面都會一致。' },
    !!hosted?.backup && { go: 'list', open: [...ACCOUNT, `${ITEM}備份`], at: DIALOG, title: '備份與還原', text: '下載整份備份，需要時從這裡還原。' },
  ],
}

/** 打開第一筆；只能看的人沒有「打開」，點那一列就好。 */
const ROW = ['.cards .card || .grid tbody button[aria-label^="打開「"] || .grid tbody td:not(.rownum)']
/** 手機上已經有別的畫面時，要先打開清單才按得到「＋」。 */
const ADD_VIEW = ['[data-guide=views]', '?.popover.menu button::＋ 圖表']
const INVITE = ['.side-foot button::邀請同事'], DATABASE = ['[aria-label=資料庫選項]'], ACCOUNT = ['.side-menu[data-use=account] > button']
const SHOWN: Partial<Record<ViewKind, string[]>> = { wide: ['.wide-page'], kanban: ['.kanban'], calendar: ['.calendar'], timeline: ['.timeline'], gallery: ['.gallery'], chart: ['.chart-page', '.chart'], overview: ['.overview'], across: ['.across'], form: ['.form-page'] }
/** 欄位名稱上的選單。 */
const head = (f: Field | undefined) => `th[data-field=${JSON.stringify(f?.name ?? '')}] > button[aria-haspopup=menu]`
/** 手機上直接是按鈕，電腦上收在同一顆裡。 */
const tool = (use: string, phone: boolean, text: string) => ({ open: phone ? [`.toolbar [data-guide=${use}]`] : ['[data-use=tools]', `${ITEM}${text}`] })

/** 這個人走得到的章節；一步都沒有的不列。 */
export const chaptersFor = (who: Who) => (Object.keys(CHAPTERS) as Chapter[]).map((id) => ({ id, name: CHAPTERS[id], steps: chapters[id](who).filter((s) => !!s) })).filter((c) => c.steps.length > 0)
